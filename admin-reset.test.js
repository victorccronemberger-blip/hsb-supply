import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { hashPassword } from "./auth.js";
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
    const nextPassword = password + " alterada";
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
