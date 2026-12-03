import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { hashPassword } from "./auth.js";
import { saoPauloDay } from "./movement-rules.js";
import { stocktakeReportRows, stocktakeReportPrint } from "./stocktake-report.js";

test("relatório usa o sistêmico da emissão, preserva zero e formata hora local", () => {
  const rows = stocktakeReportRows([
    { code: "003", name: "Balanço <amostra>", qty: 12, system: 30 },
    { code: "010", name: "Contagem sem referência", qty: 5 },
    { code: "020", name: "Sem horário registrado", qty: 0 },
  ], [
    { code: "003", s: 8, sd: "2026-12-02", st: "2026-12-03T01:15:11.000Z" },
    { code: "010", s: null, st: "2026-12-03T01:15:11.000Z" },
    { code: "020", s: 0, sd: "2026-12-03" },
  ]);
  assert.deepEqual(rows.map((row) => row.slice(0, 6)), [
    ["003", "Balanço <amostra>", 12, 4, "Sobra", 8],
    ["010", "Contagem sem referência", 5, null, "Sem saldo", null],
    ["020", "Sem horário registrado", 0, 0, "Conferido", 0],
  ]);
  assert.equal(rows[0][6].label, "02/12/2026 22:15:11");
  assert.equal(rows[1][6], null);
  assert.equal(rows[2][6].label, "03/12/2026");
  assert.equal(rows[2][6].dateOnly, true);
  const html = stocktakeReportPrint(rows, { closed: "2026-12-03T08:00:00Z", generatedAt: new Date("2026-12-03T09:00:00Z") });
  assert.deepEqual([...html.matchAll(/<th scope="col">([^<]+)<\/th>/g)].map((match) => match[1]),
    ["Código", "Descrição", "Físico contado", "Diferença", "Situação", "Saldo", "Data/Hora do saldo"]);
  assert.match(html, /Balanço &lt;amostra&gt;/);
});

async function verifyStocktakeReview(admin, staff) {
  const state = async () => {
    const response = await staff("/api/state");
    assert.equal(response.status, 200);
    return { revision: Number(response.headers.get("x-hsb-revision")), body: await response.json() };
  };
  const send = async (payload) => {
    const response = await staff("/api/stocktakes", { ...payload, key: randomUUID() });
    assert.equal(response.status, 200);
    return response.json();
  };
  const reviewPath = (id) => "/api/admin/stocktakes/" + id;
  const change = (session, action, extra = {}) => ({ id: session.id, version: session.version, action, ...extra });
  const close = (session) => send(change(session, "finish"));
  const count = (session, code, qty) => send(change(session, "add", { code, qty, note: "" }));
  const decision = (session, value) => ({ version: session.version, decision: value, reason: "Conferido em teste", key: randomUUID() });
  const before = await state();
  const [first, second, third] = before.body.items;
  let draft = await send({ action: "start" });
  draft = await count(draft, first.code, 17);
  draft = await count(draft, second.code, 0);
  const closed = await close(draft);
  assert.equal(closed.review.status, "pending");
  assert.deepEqual(await state(), before);
  const report = reviewPath(closed.id) + "/report";
  assert.equal((await staff(report + "?format=xlsx")).status, 401);
  const workbook = await admin(report + "?format=xlsx");
  assert.equal(workbook.status, 200);
  assert.match(workbook.headers.get("content-disposition"), /\.xlsx/);
  assert.equal(Buffer.from(await workbook.arrayBuffer()).subarray(0, 2).toString(), "PK");
  assert.equal((await admin(report + "?format=print")).status, 200);
  assert.deepEqual(await state(), before);
  assert.equal((await staff(reviewPath(closed.id), decision(closed, "approved"))).status, 401);
  assert.equal((await (await admin("/api/admin/stocktakes")).json()).sessions[0].id, closed.id);
  assert.ok((await (await admin(reviewPath(closed.id))).json()).entries.every((entry) => !entry.blocked));
  const overlapping = await close(await count(await send({ action: "start" }), second.code, 45));
  const approve = decision(closed, "approved");
  const replies = await Promise.all([admin(reviewPath(closed.id), approve), admin(reviewPath(closed.id), approve)]);
  for (const reply of replies) {
    assert.equal(reply.status, 200);
    assert.equal((await reply.json()).review.status, "approved");
  }
  const after = await state();
  assert.equal(after.revision, before.revision + 1);
  assert.equal(after.body.items[0].f, 17);
  assert.equal(after.body.items[1].f, 0);
  assert.equal(after.body.items[0].s, first.s);
  assert.equal(after.body.items[1].s, second.s);
  assert.deepEqual(after.body.items[2], third);
  assert.deepEqual(after.body.receipts, before.body.receipts);
  assert.equal(after.body.audit.slice(-2).every((entry) => entry.actor && entry.action === "Inventário aprovado"), true);
  assert.equal((await admin(reviewPath(overlapping.id), decision(overlapping, "approved"))).status, 409);
  assert.equal((await admin(reviewPath(closed.id), decision(closed, "rejected"))).status, 409);
  const rejection = await admin(reviewPath(overlapping.id), decision(overlapping, "rejected"));
  assert.equal(rejection.status, 200);
  assert.equal((await rejection.json()).review.status, "rejected");
  assert.deepEqual(await state(), after);
  assert.equal((await (await staff("/api/stocktakes?id=" + overlapping.id)).json()).session.review.status, "rejected");

  for (const moveBeforeClose of [true, false]) {
    let session = await count(await send({ action: "start" }), first.code, 5);
    if (!moveBeforeClose) session = await close(session);
    const live = await state();
    const movement = await staff("/api/movements", {
      id: randomUUID(), code: first.code, amount: 2, mode: "entry", day: saoPauloDay(), revision: live.revision,
    });
    assert.equal(movement.status, 200);
    if (moveBeforeClose) session = await close(session);
    const changed = await state();
    assert.equal((await admin(reviewPath(session.id), decision(session, "approved"))).status, 409);
    assert.deepEqual(await state(), changed);
    assert.equal((await admin(reviewPath(session.id), decision(session, "rejected"))).status, 200);
  }
}

test("admin provisionado, sessão separada, reset temporário e troca obrigatória", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cyara-reset-")),
    base = "http://127.0.0.1:31858";
  const adminPassword = "Acesso administrativo descartável 2026";
  const seedFile = join(dir, "test-admin.json");
  writeFileSync(
    seedFile,
    JSON.stringify({
      id: randomUUID(),
      passwordHash: await hashPassword(adminPassword),
    }),
  );
  let server;
  async function start() {
    server = spawn(process.execPath, ["server.js"], {
      cwd: new URL(".", import.meta.url),
      env: {
        ...process.env,
        HSB_LOCAL_HTTP: "1",
        CYARA_TEST_ADMIN_SEED: seedFile,
        HSB_DATA_DIR: dir,
        PORT: "31858",
      },
      stdio: "ignore",
    });
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(base + "/health")).ok) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 50));
    }
    throw Error("API indisponível");
  }
  async function stop() {
    if (server) {
      const child = server;
      server = null;
      await new Promise((resolve) => {
        child.once("exit", resolve);
        child.kill();
      });
    }
  }
  function client() {
    const cookies = new Map();
    return async (path, body) => {
      const r = await fetch(base + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          "Content-Type": "application/json",
          "X-HSB-Request": "1",
          Cookie: [...cookies.values()].join("; "),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      for (const entry of r.headers.getSetCookie()) {
        const pair = entry.split(";")[0];
        cookies.set(pair.split("=")[0], pair);
      }
      return r;
    };
  }
  const admin = client(),
    staff = client(),
    other = client();
  const password = "Uma senha pessoal para testes 2026";
  try {
    await start();
    assert.equal(
      (await admin("/login", { matricula: "ADMIN", password: adminPassword }))
        .status,
      204,
    );
    assert.equal((await admin("/api/admin/users")).status, 401);
    assert.equal(
      (
        await admin("/admin/login", {
          matricula: "admin",
          password: adminPassword,
        })
      ).status,
      204,
    );
    const owner = (await (await admin("/api/admin/me")).json()).user;
    assert.equal(owner.isAdmin, true);
    const registration = await other("/register", {
      nome: "Ana",
      sobrenome: "Teste",
      cargo: "warehouse_clerk",
      matricula: "R-001",
      password,
    });
    assert.equal(registration.status, 201);
    let user = (await registration.json()).user;
    assert.equal(user.status, "pending");
    let detail = await (await admin("/api/admin/users/" + user.id)).json();
    const approved = await admin("/api/admin/users/" + user.id, {
      version: user.version,
      status: "active",
      cargo: user.cargo,
      isAdmin: false,
      overrides: {},
    });
    assert.equal(approved.status, 200);
    detail = await approved.json();
    user = detail.user;
    assert.equal(
      (await staff("/login", { matricula: user.matricula, password })).status,
      204,
    );
    assert.equal((await staff("/api/state")).status, 200);
    await verifyStocktakeReview(admin, staff);
    assert.equal(
      (await staff("/admin/login", { matricula: user.matricula, password }))
        .status,
      403,
    );
    assert.equal(
      (
        await staff("/api/admin/users/" + user.id + "/reset-password", {
          version: user.version,
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await admin("/api/admin/users/" + user.id + "/reset-password", {
          version: user.version - 1,
        })
      ).status,
      409,
    );
    assert.equal((await staff("/api/me")).status, 200);
    const reset = await admin(
      "/api/admin/users/" + user.id + "/reset-password",
      { version: user.version },
    );
    assert.equal(reset.status, 200);
    const result = await reset.json();
    assert.equal(result.user.mustChangePassword, true);
    assert.equal(result.user.status, "active");
    assert.match(result.temporaryPassword, /^[A-Za-z0-9_-]{16}$/);
    assert.ok(Date.parse(result.expiresAt) > Date.now() + 29 * 60000);
    assert.equal((await staff("/api/me")).status, 401);
    assert.equal(
      (await staff("/login", { matricula: user.matricula, password })).status,
      401,
    );
    assert.equal(
      (
        await staff("/login", {
          matricula: user.matricula,
          password: result.temporaryPassword,
        })
      ).status,
      204,
    );
    assert.equal(
      (await (await staff("/api/me")).json()).user.mustChangePassword,
      true,
    );
    assert.equal((await staff("/api/state")).status, 403);
    assert.equal(
      (await staff("/api/movements", { id: crypto.randomUUID() })).status,
      403,
    );
    assert.equal(
      (
        await other("/login", {
          matricula: user.matricula,
          password: result.temporaryPassword,
        })
      ).status,
      204,
    );
    const nextPassword = "Nova8@Ab";
    assert.equal((await staff("/api/me/password", {
      currentPassword: result.temporaryPassword, newPassword: "Nova7Ab",
    })).status, 422);
    assert.equal(
      (
        await staff("/api/me/password", {
          currentPassword: result.temporaryPassword,
          newPassword: nextPassword,
        })
      ).status,
      204,
    );
    assert.equal((await other("/api/me")).status, 401);
    assert.equal((await staff("/api/state")).status, 200);
    assert.equal(
      (await (await staff("/api/me")).json()).user.mustChangePassword,
      false,
    );
    assert.equal(
      (
        await other("/login", {
          matricula: user.matricula,
          password: result.temporaryPassword,
        })
      ).status,
      401,
    );
    detail = await (await admin("/api/admin/users/" + user.id)).json();
    const expiry = await (
      await admin("/api/admin/users/" + user.id + "/reset-password", {
        version: detail.user.version,
      })
    ).json();
    const db = new DatabaseSync(join(dir, "supply.sqlite"));
    db.prepare(
      "UPDATE users SET temporary_password_expires_at=? WHERE id=?",
    ).run(new Date(Date.now() - 1000).toISOString(), user.id);
    const audit = db
      .prepare("SELECT * FROM auth_events WHERE action='password_reset'")
      .all();
    assert.equal(audit.length, 2);
    assert.ok(!JSON.stringify(audit).includes(expiry.temporaryPassword));
    db.close();
    assert.equal(
      (
        await other("/login", {
          matricula: user.matricula,
          password: expiry.temporaryPassword,
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await admin("/api/admin/users/" + owner.id + "/reset-password", {
          version: owner.version,
        })
      ).status,
      422,
    );
    const ownerPassword = "Uma frase da administração Cyara 2026";
    assert.equal(
      (
        await admin("/api/admin/password", {
          currentPassword: adminPassword,
          newPassword: ownerPassword,
        })
      ).status,
      204,
    );
    assert.equal((await admin("/api/me")).status, 401);
    await stop();
    await start();
    assert.equal(
      (
        await other("/admin/login", {
          matricula: "ADMIN",
          password: adminPassword,
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await other("/admin/login", {
          matricula: "ADMIN",
          password: ownerPassword,
        })
      ).status,
      204,
    );
    const database = new DatabaseSync(join(dir, "supply.sqlite"));
    assert.equal(
      database
        .prepare(
          "SELECT COUNT(*) AS n FROM auth_events WHERE action='deployment_admin_created'",
        )
        .get().n,
      1,
    );
    assert.equal(
      database.prepare("SELECT COUNT(*) AS n FROM users").get().n,
      2,
    );
    database.close();
  } finally {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
