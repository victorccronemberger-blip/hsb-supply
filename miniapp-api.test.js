import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { saoPauloDay } from "./movement-rules.js";
test("API confirma uma vez, persiste após reinício e recusa concorrência", async () => {
  const data = mkdtempSync(join(tmpdir(), "cyara-api-"));
  const url = "http://127.0.0.1:31856";
  let server, cookie;
  async function start() {
    server = spawn(process.execPath, ["server.js"], {
      cwd: new URL(".", import.meta.url),
      env: {
        ...process.env,
        HSB_LOCAL_HTTP: "1",
        CYARA_SKIP_ADMIN_SEED: "1",
        HSB_DATA_DIR: data,
        PORT: "31856",
      },
      stdio: "ignore",
    });
    for (let i = 0; i < 80; i++) {
      try {
        if ((await fetch(url + "/health")).ok) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 50));
    }
    throw Error("Backend indisponível");
  }
  async function stop() {
    if (server) {
      const process = server;
      server = null;
      await new Promise((resolve) => {
        process.once("exit", resolve);
        process.kill();
      });
    }
  }
  const headers = () => ({
    "Content-Type": "application/json",
    "X-HSB-Request": "1",
    ...(cookie ? { Cookie: cookie } : {}),
  });
  const post = (operation) =>
    fetch(url + "/api/movements", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(operation),
    });
  try {
    await start();
    const login = await fetch(url + "/login", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ password: "almox" }),
    });
    assert.equal(login.status, 204);
    cookie = login.headers.get("set-cookie").split(";")[0];
    const response = await fetch(url + "/api/state", { headers: headers() });
    const initial = await response.json();
    const item = initial.items[0];
    let rev = Number(response.headers.get("x-hsb-revision"));
    const operation = {
      id: crypto.randomUUID(),
      revision: rev,
      code: item.code,
      mode: "entry",
      amount: 50,
      day: saoPauloDay(),
    };
    const result = await post(operation);
    assert.equal(result.status, 200);
    const confirmation = await result.json();
    await stop();
    await start();
    assert.deepEqual(await (await post(operation)).json(), confirmation);
    const latest = await fetch(url + "/api/state", { headers: headers() });
    const state = await latest.json();
    const x = state.items[0];
    assert.equal(x.s, item.s);
    assert.equal(x.f, (item.f ?? 0) + 50);
    assert.equal(x.st, item.st);
    assert.equal(x.ft, confirmation.updatedAt);
    assert.equal(Number(latest.headers.get("x-hsb-revision")), rev + 1);
    assert.equal((await post({ ...operation, amount: 51 })).status, 409);
    assert.equal(
      (await post({ ...operation, id: crypto.randomUUID() })).status,
      409,
    );
    assert.equal(
      (
        await post({
          ...operation,
          id: crypto.randomUUID(),
          revision: rev + 1,
          amount: -1,
        })
      ).status,
      422,
    );
    const count = await post({
      ...operation, id: crypto.randomUUID(), revision: rev + 1,
      mode: "physical-count", amount: 100,
    });
    assert.equal(count.status, 200);
    const row = {
      day: operation.day, code: item.code, name: item.name, segment: "", location: "",
      unit: "", ofr: "", index: "", file: "Conferência.xlsx", saldo: null,
      requested: 50, confirmed: 50, conference: true, loaded: null,
    };
    const jsonPost = (path, body) => fetch(url + path, {
      method: "POST", headers: headers(), body: JSON.stringify(body),
    });
    const tracking = await jsonPost("/api/attention", {
      code: item.code, note: "Conferir lote", done: false, revision: rev + 2,
    });
    assert.equal(tracking.status, 200);
    const tracked = await tracking.json();
    const attention = () => fetch(url + "/api/attention", { headers: headers() }).then((response) => response.json());
    const alert = (await attention()).items[0];
    assert.equal(alert.note, "Conferir lote");
    const draft = {
      day: row.day, event: "principal", version: 0,
      draft: { date: row.day, file: row.file, recs: [row] },
    };
    assert.equal((await jsonPost("/api/conference-drafts", draft)).status, 200);
    assert.equal((await jsonPost("/api/conference-drafts", draft)).status, 200);
    assert.equal((await jsonPost("/api/conference-drafts", {
      ...draft, draft: { ...draft.draft, recs: [{ ...row, confirmed: 49 }] },
    })).status, 409);
    const payload = (receipt, attentionReviewed = [{ code: item.code, at: alert.at }]) => ({
      revision: tracked.revision, attentionReviewed, delta: { items: [], receipts: [receipt], audit: [], batches: [] },
    });
    assert.equal((await jsonPost("/api/state", payload(row))).status, 422);
    assert.equal((await jsonPost("/api/state", payload({
      ...row, confirmed: 49, afterPhysicalCount: true,
    }))).status, 409);
    const ready = { ...row, afterPhysicalCount: true };
    const skipped = await jsonPost("/api/state", payload(ready, []));
    assert.equal(skipped.status, 409);
    assert.match((await skipped.json()).message, /itens de Atenção/);
    assert.equal((await jsonPost("/api/state", payload(ready, [{ code: item.code, at: x.ft }]))).status, 409);
    const check = await jsonPost("/api/state", payload(ready));
    assert.equal(check.status, 200);
    const finished = await fetch(url + "/api/state", { headers: headers() });
    const finishedState = await finished.json();
    assert.equal(finishedState.items[0].f, 150);
    assert.equal(finishedState.items[0].s, item.s);
    assert.equal(finishedState.items[0].ft, finished.headers.get("x-hsb-updated-at"));
    assert.equal(finishedState.receipts.at(-1).loaded, finishedState.items[0].ft);
    assert.equal(finishedState.audit.at(-1).action, "Item de Atenção na manobra");
    assert.equal((await attention()).items[0].done, false);
    const drafts = await fetch(url + "/api/conference-drafts", { headers: headers() });
    assert.deepEqual(await drafts.json(), { drafts: [] });
    assert.equal((await jsonPost("/api/conference-drafts", draft)).status, 409);
    const withdrawal = await post({
      ...operation, id: crypto.randomUUID(), revision: tracked.revision + 1,
      mode: "withdrawal", amount: 20,
    });
    assert.equal(withdrawal.status, 200);
    const complete = await jsonPost("/api/attention", {
      code: item.code, done: true, revision: tracked.revision + 2,
    });
    assert.equal(complete.status, 200);
    assert.equal((await attention()).items[0].done, true);
    const after = await fetch(url + "/api/state", { headers: headers() }).then((response) => response.json());
    assert.equal(after.items[0].f, 130);
    assert.equal(after.items[0].s, item.s);
    const startInventory = { action: "start", key: crypto.randomUUID() };
    const opened = await (await jsonPost("/api/stocktakes", startInventory)).json();
    const part = { action: "add", id: opened.id, version: opened.version,
      key: crypto.randomUUID(), code: item.code, qty: 0.1, note: "Prateleira A" };
    const firstPart = await (await jsonPost("/api/stocktakes", part)).json();
    assert.equal(firstPart.entries[0].qty, 0.1);
    assert.equal((await (await jsonPost("/api/stocktakes", part)).json()).entries[0].qty, 0.1);
    assert.equal((await jsonPost("/api/stocktakes", {
      ...part, action: "correct", key: crypto.randomUUID(), lineVersion: opened.version,
    })).status, 409);
    const secondPart = await (await jsonPost("/api/stocktakes", {
      ...part, key: crypto.randomUUID(), qty: 0.2,
    })).json();
    assert.equal(secondPart.entries[0].qty, 0.3);
    assert.equal(secondPart.entries[0].physical, 130);
    const remove = { action: "remove", id: opened.id, version: secondPart.version, code: item.code,
      lineVersion: secondPart.entries[0].version, key: crypto.randomUUID() };
    assert.equal((await jsonPost("/api/stocktakes", { ...remove, lineVersion: firstPart.version })).status, 409);
    const removed = await (await jsonPost("/api/stocktakes", remove)).json();
    assert.deepEqual(removed.entries, []);
    assert.deepEqual(await (await jsonPost("/api/stocktakes", remove)).json(), removed);
    assert.equal((await jsonPost("/api/stocktakes", {
      ...part, key: crypto.randomUUID(), version: secondPart.version,
    })).status, 409);
    const recounted = await (await jsonPost("/api/stocktakes", {
      ...part, key: crypto.randomUUID(), version: removed.version, qty: 0,
    })).json();
    assert.equal(recounted.entries[0].qty, 0);
    assert.equal((await jsonPost("/api/stocktakes", { ...remove, key: crypto.randomUUID() })).status, 409);
    const activity = await fetch(url + `/api/stocktakes/${opened.id}/activity`, { headers: headers() }).then((r) => r.json());
    const removals = activity.activity.filter((event) => event.action === "remove");
    assert.equal(removals.length, 1);
    assert.equal(removals[0].qty, 0.3);
    assert.equal(removals[0].total, null);
    const finish = { action: "finish", id: opened.id, version: recounted.version, key: crypto.randomUUID() };
    const closed = await (await jsonPost("/api/stocktakes", finish)).json();
    assert.ok(closed.closed);
    assert.equal(closed.entries[0].systemAtClose, item.s);
    assert.equal((await (await jsonPost("/api/stocktakes", startInventory)).json()).id, closed.id);
    assert.equal((await jsonPost("/api/stocktakes", {
      ...part, key: crypto.randomUUID(), version: closed.version,
    })).status, 409);
    assert.equal((await jsonPost("/api/stocktakes", {
      ...remove, key: crypto.randomUUID(), version: closed.version, lineVersion: recounted.version,
    })).status, 409);
    const inventorySnapshot = await fetch(url + "/api/state", { headers: headers() });
    assert.deepEqual(await inventorySnapshot.json(), after);
  } finally {
    await stop();
    rmSync(data, { recursive: true, force: true });
  }
});
