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
    assert.equal(x.s, (item.s ?? 0) + 50);
    assert.equal(x.f, (item.f ?? 0) + 50);
    assert.equal(x.st, confirmation.updatedAt);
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
  } finally {
    await stop();
    rmSync(data, { recursive: true, force: true });
  }
});
