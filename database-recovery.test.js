import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";
import { test } from "node:test";
import { hashPassword } from "./auth.js";
import { saoPauloDay } from "./movement-rules.js";
import { makeXlsx } from "./public/xlsx.js";

test("banco ativo restaura a operação completa sem duplicar movimentos ou sessões", { timeout: 90000 }, async (t) => {
  const base = "http://127.0.0.1:31872";
  const workspace = mkdtempSync(join(tmpdir(), "cyara-recovery-test-"));
  const [source, backups, recovered] = ["source", "backups", "recovered"].map((name) => join(workspace, name));
  for (const directory of [source, backups, recovered]) mkdirSync(directory);
  const password = "Senha sintética para recuperação";
  const seed = join(workspace, "admin.json");
  writeFileSync(seed, JSON.stringify({ id: randomUUID(), passwordHash: await hashPassword(password) }));
  const cwd = new URL(".", import.meta.url);
  let processHandle;
  async function start(data) {
    processHandle = spawn(process.execPath, ["server.js"], { cwd, stdio: "ignore",
      env: { ...process.env, HSB_DATA_DIR: data, PORT: "31872", HSB_LOCAL_HTTP: "1", CYARA_TEST_ADMIN_SEED: seed, CYARA_SKIP_ADMIN_SEED: "0" } });
    for (let attempt = 0; attempt < 100; attempt++) {
      try { if ((await fetch(base + "/health", { signal: AbortSignal.timeout(1000) })).ok) return; } catch {}
      if (processHandle.exitCode !== null) break;
      await setTimeout(60);
    }
    throw Error("Servidor de recuperação indisponível.");
  }
  async function stop() {
    if (processHandle?.exitCode === null && processHandle.signalCode === null)
      await new Promise((resolve) => { processHandle.once("exit", resolve); processHandle.kill(); });
  }
  t.after(async () => { await stop(); rmSync(workspace, { recursive: true, force: true }); });

  async function request(path, { cookie, data, bytes, expected = 200 } = {}) {
    const method = data === undefined && bytes === undefined ? "GET" : "POST";
    const response = await fetch(base + path, { method, headers: { ...(cookie && { Cookie: cookie }), "X-HSB-Request": "1",
      "Content-Type": bytes ? "application/octet-stream" : "application/json" },
      body: bytes ?? (data === undefined ? undefined : JSON.stringify(data)), signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, expected, `${path}: ${response.status === expected ? "" : await response.clone().text()}`);
    return response;
  }
  const login = async (path, matricula = "ADMIN") => (await request(path, { data: { matricula, password }, expected: 204 }))
    .headers.get("set-cookie").split(";")[0];
  let worker, admin;
  const operation = async (path, data, cookie = worker) => (await request(path, { data, cookie })).json();
  async function state() {
    const response = await request("/api/state", { cookie: worker });
    return { data: await response.json(), revision: Number(response.headers.get("x-hsb-revision")), updatedAt: response.headers.get("x-hsb-updated-at") };
  }
  const stocktake = (action, values = {}) => operation("/api/stocktakes", { action, key: randomUUID(), ...values });

  await start(source);
  worker = await login("/login");
  admin = await login("/admin/login");
  const registration = await request("/register", { data: { nome: "Auxiliar", sobrenome: "Teste",
    matricula: "QA-RESTORE", cargo: "supply_assistant", password }, expected: 201 });
  const { user: member } = await registration.json();
  await operation(`/api/admin/users/${member.id}`, { version: member.version, cargo: member.cargo,
    status: "active", isAdmin: false, overrides: { "inventory.write": false } }, admin);
  const initial = await state();
  const item = initial.data.items.find((row) => row.code === "31");
  const { code } = item;
  const day = saoPauloDay();
  const preReceipt = { id: randomUUID(), code, day, mode: "system-count", amount: 77, revision: initial.revision };
  const system = await operation("/api/movements", preReceipt);
  const file = "Espelho sintético.xlsx";
  const workbookBytes = Buffer.from(await makeXlsx([{ name: "Manobra", headers: ["Código", "Quantidade"], rows: [[code, 5]] }]).arrayBuffer());
  const upload = await request("/api/conference-workbooks", { cookie: worker, bytes: workbookBytes });
  const { digest } = await upload.json();
  async function draft(event, confirmed) {
    const row = { code, day, event, name: item.name, segment: item.segment, file, workbook: digest, confirmed, requested: 5,
      invoiceLines: [{ number: "009812", expected: 5, confirmed }], conference: true, saldo: null, location: "", unit: "", ofr: "", index: "" };
    const saved = await operation("/api/conference-drafts", { day, event, version: 0,
      draft: { date: day, file, mode: "mixed", notes: ["009812"], recs: [row] } });
    return { day, event, key: randomUUID(), version: saved.version };
  }
  const pending = await draft("pendente", null);
  const committed = await draft("fechada", 4);
  const finish = await operation("/api/conference-finish", committed);
  await operation("/api/attention", { code, note: "Localizar o volume restante", done: false, due: day, expectedVersion: 0,
    evidence: [{ kind: "receipt", day, event: "fechada", loaded: finish.updatedAt }] });

  const opened = await stocktake("start");
  const jpeg = Buffer.concat([Buffer.from([255, 216, 255]), Buffer.alloc(130, 12), Buffer.from([255, 217])]);
  const counted = await stocktake("add", { id: opened.id, version: opened.version, code, qty: 3, note: "Etiqueta conferida", photo: jpeg.toString("base64") });
  const closed = await stocktake("finish", { id: opened.id, version: counted.version });
  const reviewPath = `/api/admin/stocktakes/${opened.id}`;
  const approval = { decision: "approved", version: closed.version, key: randomUUID() };
  const approved = await operation(reviewPath, approval, admin);
  const before = await state();
  const beforeItem = before.data.items.find((row) => row.code === code);
  assert.equal(beforeItem.f, 3);
  assert.equal(beforeItem.s, 77);
  assert.equal(beforeItem.st, system.updatedAt);
  assert.equal(beforeItem.ft, before.updatedAt);
  const blocked = await request("/api/state", { cookie: worker, expected: 409, data: { revision: before.revision, restore: initial.data } });
  assert.equal((await blocked.json()).code, "DATABASE_RECOVERY_REQUIRED");

  const { stdout } = await promisify(execFile)(process.execPath, ["scripts/backup-database.js", backups],
    { cwd, env: { ...process.env, HSB_DATA_DIR: source } });
  const snapshot = JSON.parse(stdout);
  assert.equal(snapshot.revision, before.revision);
  assert.equal(snapshot.updatedAt, before.updatedAt);
  assert.equal(snapshot.sha256, createHash("sha256").update(readFileSync(snapshot.file)).digest("hex"));
  assert.equal(readdirSync(backups).length, 1);
  assert.deepEqual(await state(), before);

  // O original continua funcionando. Uma alteração posterior só existe no banco original.
  await operation("/api/movements", { id: randomUUID(), code, day, mode: "entry", amount: 6, revision: before.revision });
  assert.equal((await state()).data.items.find((row) => row.code === code).f, 9);
  copyFileSync(snapshot.file, join(recovered, "supply.sqlite"));
  await stop();
  await start(recovered);
  await request("/api/state", { cookie: worker, expected: 401 });
  await request(reviewPath, { cookie: admin, expected: 401 });
  worker = await login("/login");
  admin = await login("/admin/login");
  assert.deepEqual(await state(), before);
  const restoredBook = await request(`/api/conference-workbooks/${digest}`, { cookie: worker });
  assert.deepEqual(Buffer.from(await restoredBook.arrayBuffer()), workbookBytes);
  const memberCookie = await login("/login", "QA-RESTORE");
  const memberProfile = await (await request("/api/me", { cookie: memberCookie })).json();
  assert.equal(memberProfile.user.id, member.id);
  assert.equal(memberProfile.permissions["inventory.write"], false);
  const restoredDraft = await (await request(`/api/conference-drafts?day=${day}&event=${pending.event}`, { cookie: worker })).json();
  assert.equal(restoredDraft.version, pending.version);
  const details = await (await request(reviewPath, { cookie: admin })).json();
  const restoredPhoto = await request(`${reviewPath}/photos/${details.photos[0].id}`, { cookie: admin });
  assert.deepEqual(Buffer.from(await restoredPhoto.arrayBuffer()), jpeg);
  assert.deepEqual(await operation("/api/conference-finish", committed), finish);
  assert.deepEqual(await operation("/api/movements", preReceipt), system);
  assert.deepEqual(await operation(reviewPath, approval, admin), approved);
  assert.deepEqual(await state(), before);
  t.diagnostic(`Revisão ${before.revision} restaurada com documentos, versões, saldos e registros de reenvio.`);
});
