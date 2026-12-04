import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { hashPassword, ROLES } from "./auth.js";
import { saoPauloDay } from "./movement-rules.js";
import { physicalCountDay } from "./public/receipt-rules.js";

test("50 sessões e manobras concorrentes com confirmação idempotente", { timeout: 120000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "cyara-50-"));
  const base = "http://127.0.0.1:31869";
  let child;
  const start = async () => {
    child = spawn(process.execPath, ["server.js"], { cwd: new URL(".", import.meta.url),
      env: { ...process.env, HSB_DATA_DIR: dir, PORT: "31869", HSB_LOCAL_HTTP: "1", CYARA_SKIP_ADMIN_SEED: "1" }, stdio: "ignore" });
    for (let attempt = 0; attempt < 100; attempt++) {
      try { if ((await fetch(base + "/health")).ok) return; } catch {}
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    throw Error("Servidor de teste indisponível.");
  };
  const stop = async () => {
    if (!child || child.exitCode !== null) return;
    await new Promise((resolve) => { child.once("exit", resolve); child.kill(); });
  };
  const password = "Credencial descartável 50";
  const users = Array.from({ length: 50 }, (_, index) => ({ id: randomUUID(), matricula: `CARGA-${index + 1}`, role: ROLES[index % 5].id }));
  const request = (path, user, body) => fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(user?.cookie ? { Cookie: user.cookie } : {}), "X-HSB-Request": "1", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(45000),
  });
  async function state() {
    const response = await request("/api/state", users[0]);
    assert.ok(response.ok, await response.clone().text());
    return { revision: Number(response.headers.get("x-hsb-revision")), data: await response.json() };
  }
  const p95 = (measurements) => Math.round([...measurements].sort((a, b) => a - b)[Math.ceil(measurements.length * 0.95) - 1]);
  try {
    await start();
    const hash = await hashPassword(password);
    const db = new DatabaseSync(join(dir, "supply.sqlite"));
    const stamp = new Date().toISOString();
    const insert = db.prepare(`INSERT INTO users (id,given_name,family_name,matricula,role_id,password_hash,status,created_at,updated_at,password_changed_at)
      VALUES (?,'Carga','Teste',?,?,?,'active',?,?,?)`);
    for (const user of users) insert.run(user.id, user.matricula, user.role, hash, stamp, stamp, stamp);
    db.close();

    const timings = await Promise.all(users.map(async (user) => {
      const timer = performance.now();
      const result = await request("/login", null, { matricula: user.matricula, password });
      assert.equal(result.status, 204, `${user.role}: ${await result.text()}`);
      user.cookie = result.headers.get("set-cookie").split(";")[0];
      return performance.now() - timer;
    }));
    const accounts = await Promise.all(users.map((user) => request("/api/me", user).then((result) => result.json())));
    assert.deepEqual(accounts.map(({ user }) => user.cargo), users.map((user) => user.role));
    assert.ok(accounts.every(({ permissions }) => permissions["receipts.import"]));
    const initial = await state();
    const [primary, missing] = initial.data.items;
    const day = saoPauloDay();
    const file = "Espelho sintético.xlsx";
    function row(item, event, confirmed) {
      return { day, event, code: item.code, name: item.name, segment: item.segment, location: "", unit: "", ofr: "", index: "",
        file, saldo: null, requested: 1, confirmed, conference: true };
    }
    async function draft(user, event) {
      const response = await request("/api/conference-drafts", user, { day, event, version: 0,
        draft: { date: day, file, recs: [row(primary, event, 1), row(missing, event, 0)] } });
      assert.equal(response.status, 200, await response.clone().text());
      return { day, event, version: (await response.json()).version, key: randomUUID() };
    }
    const operations = await Promise.all(users.map((user, index) => draft(user, `carga-${index + 1}`)));
    for (const [index, user] of users.slice(0, 5).entries()) {
      assert.equal((await request("/api/conference-finish", user, operations[index + 5])).status, 409);
    }
    const commits = await Promise.all(users.map(async (user, index) => {
      const startTime = performance.now();
      const response = await request("/api/conference-finish", user, operations[index]);
      assert.equal(response.status, 200, await response.clone().text());
      const result = await response.json();
      assert.deepEqual(Object.keys(result).sort(), ["count", "day", "event", "revision", "updatedAt"]);
      return { result, elapsed: performance.now() - startTime };
    }));
    const committed = await state();
    assert.equal(committed.revision, initial.revision + 50);
    assert.equal(new Set(commits.map(({ result }) => result.revision)).size, 50);
    assert.equal(committed.data.items[0].f, (primary.f ?? 0) + 50);
    assert.equal(committed.data.items[0].s, primary.s);
    assert.equal(committed.data.items[1].f, missing.f);
    assert.deepEqual(committed.data.items[1], missing);

    const duplicate = await Promise.all(users.slice(0, 2).map((user) => draft(user, "disputa")));
    const race = await Promise.all(duplicate.map((body, index) => request("/api/conference-finish", users[index], body)));
    assert.deepEqual(race.map(({ status }) => status).sort(), [200, 409]);
    const rejected = race.findIndex(({ status }) => status === 409);
    assert.equal((await request(`/api/conference-drafts?day=${day}&event=disputa`, users[rejected])).status, 200);
    const track = await draft(users[2], "revisar-atencao");
    const beforeAttention = await state();
    const annotated = await request("/api/attention", users[3], { code: primary.code, note: "Atenção no teste", done: false, revision: beforeAttention.revision });
    assert.equal(annotated.status, 200);
    assert.equal((await request("/api/conference-finish", users[2], track)).status, 409);
    assert.equal((await state()).data.items[0].f, (primary.f ?? 0) + 51);

    await stop();
    await start();
    const retried = await request("/api/conference-finish", users[0], operations[0]);
    assert.equal(retried.status, 200);
    assert.deepEqual(await retried.json(), commits[0].result);
    assert.equal((await request("/api/conference-finish", users[0], { ...operations[0], version: 2 })).status, 409);
    assert.equal((await request("/api/conference-finish", users[1], operations[0])).status, 409);
    const final = await state();
    assert.equal(final.data.items[0].f, (primary.f ?? 0) + 51);
    assert.equal(final.data.items[0].s, primary.s);
    assert.equal(final.data.audit.filter((event) => event.action === "Entrada de recebimento").length -
      initial.data.audit.filter((event) => event.action === "Entrada de recebimento").length, 102);
    const fresh = new DatabaseSync(join(dir, "supply.sqlite"));
    assert.equal(fresh.prepare("SELECT count(DISTINCT user_id) AS total FROM operation_authors WHERE kind='conference'").get().total, 50);
    const administrator = users.at(-1);
    fresh.prepare("UPDATE users SET is_admin=1 WHERE id=?").run(administrator.id);
    fresh.close();
    const adminLogin = await request("/admin/login", null, { matricula: administrator.matricula, password });
    assert.equal(adminLogin.status, 204);
    const admin = { cookie: adminLogin.headers.get("set-cookie").split(";")[0] };
    const sharedEvent = "equipe-50";
    const invoice = "543998";
    const materials = final.data.items.slice(2).filter((item) =>
      /^\d{1,8}$/.test(item.code) && physicalCountDay(item) !== day).slice(0, users.length);
    assert.equal(materials.length, 50);
    const recs = materials.map((item) => ({ ...row(item, sharedEvent, null),
      invoiceLines: [{ number: invoice, expected: 1, confirmed: null }] }));
    const prepared = await request("/api/admin/prep/conference-drafts", admin, { day, event: sharedEvent, version: 0,
      draft: { date: day, file, mode: "invoice", notes: [invoice], recs } });
    assert.equal(prepared.status, 200, await prepared.clone().text());
    const activation = await request("/api/admin/conference-global", admin, { day, event: sharedEvent, version: 1 });
    assert.equal(activation.status, 200, await activation.clone().text());
    let { id: globalId } = (await activation.json()).active;
    const received = materials.map((_, index) => index === 0 ? 0 : index === 1 ? 0.5 : 1);
    const shared = await Promise.all(users.map(async (user, index) => {
      const startTime = performance.now();
      const response = await request("/api/conference-global/lines", user, { id: globalId, key: randomUUID(),
        code: materials[index].code, note: invoice, before: null, confirmed: received[index] });
      assert.equal(response.status, 200, await response.clone().text());
      return performance.now() - startTime;
    }));
    let progress = await request("/api/conference-global", users[1]).then((response) => response.json());
    assert.equal(progress.active.done, 50);
    assert.equal((await state()).revision, final.revision);
    const withdrawn = await request("/api/admin/conference-global/withdraw", admin, { id: globalId, version: progress.active.version });
    assert.equal(withdrawn.status, 200, await withdrawn.clone().text());
    assert.equal((await request(`/api/conference-global?id=${globalId}`, users[1]).then((response) => response.json())).previousStatus, "withdrawn");
    const resume = await request("/api/admin/conference-global", admin, { day, event: sharedEvent, version: progress.active.version + 1 });
    assert.equal(resume.status, 200, await resume.clone().text());
    progress = await resume.json();
    assert.notEqual(progress.active.id, globalId);
    assert.equal(progress.active.done, 50);
    globalId = progress.active.id;
    const closing = { day, event: sharedEvent, version: progress.active.version, globalId, key: randomUUID() };
    assert.equal((await request("/api/conference-finish", users[1], closing)).status, 403);
    let closed;
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await request("/api/admin/prep/conference-finish", admin, closing);
      assert.equal(response.status, 200, await response.clone().text());
      closed = await response.json();
      assert.equal(closed.revision, final.revision + 1);
    }
    const reportPath = "/api/conference-report?" + new URLSearchParams({ day, event: sharedEvent, closed: closed.updatedAt });
    assert.equal((await request(reportPath, null)).status, 401);
    const report = await request(reportPath, users[1]).then((response) => response.json());
    assert.deepEqual(report.shortages.map(({ code, quantity }) => [code, quantity]).sort(),
      [[materials[0].code, 1], [materials[1].code, 0.5]].sort());
    assert.deepEqual(report.overages, []);
    assert.deepEqual(report.mirror, []);
    const afterShared = await state();
    const afterByCode = new Map(afterShared.data.items.map((item) => [item.code, item]));
    for (const [index, item] of materials.entries()) {
      assert.equal(afterByCode.get(item.code).f, received[index] > 0 ? (item.f ?? 0) + received[index] : item.f, item.code);
      assert.equal(afterByCode.get(item.code).s, item.s, item.code);
    }
    t.diagnostic(`P95 local de 50 confirmações na mesma manobra global: ${p95(shared)} ms.`);
    const permissions = new DatabaseSync(join(dir, "supply.sqlite"));
    const deny = permissions.prepare("INSERT INTO user_permissions (user_id,permission,allowed) VALUES (?,?,0)");
    deny.run(users[0].id, "receipts.import");
    deny.run(users[1].id, "inventory.read");
    permissions.close();
    assert.equal((await request("/api/conference-finish", users[0], operations[0])).status, 403);
    assert.equal((await request("/api/conference-finish", users[1], operations[1])).status, 403);
    t.diagnostic(`P95 local de 50 logins: ${p95(timings)} ms. P95 de 50 fechamentos: ${p95(commits.map(({ elapsed }) => elapsed))} ms.`);
  } finally {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
