import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { request as httpRequest } from "node:http";
import { saoPauloDay } from "./movement-rules.js";
const password = "Uma frase segura para teste 2026";
test("cadastro, aprovação, SQL injection, permissões, exceções e sessões persistentes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cyara-auth-")),
    base = "http://127.0.0.1:31857";
  let server;
  async function start() {
    server = spawn(process.execPath, ["server.js"], {
      cwd: new URL(".", import.meta.url),
      env: {
        ...process.env,
        HSB_LOCAL_HTTP: "1",
        CYARA_SKIP_ADMIN_SEED: "1",
        HSB_DATA_DIR: dir,
        PORT: "31857",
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
      await new Promise((r) => {
        child.once("exit", r);
        child.kill();
      });
    }
  }
  function client() {
    let cookie = "";
    const cookies = new Map();
    const action = async (path, body, extra = {}) => {
      const r = await fetch(base + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          "Content-Type": "application/json",
          "X-HSB-Request": "1",
          Cookie: cookie,
          ...extra,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (r.headers.has("set-cookie")) {
        const entry = r.headers.get("set-cookie").split(";")[0];
        cookies.set(entry.split("=")[0], entry);
        cookie = [...cookies.values()].join("; ");
      }
      return r;
    };
    action.cookie = () => cookie;
    return action;
  }
  const admin = client(),
    anonymous = client(),
    staff = client(),
    legacy = client();
  const profile = {
    nome: "Victor",
    sobrenome: "D’Ávila",
    cargo: "corporate",
    matricula: "0001",
    password,
  };
  try {
    await start();
    assert.equal((await legacy("/login", { password: "almox" })).status, 204);
    assert.equal((await anonymous("/register", profile)).status, 403);
    assert.equal(
      (
        await anonymous("/register", {
          ...profile,
          bootstrapPassword: "errada",
        })
      ).status,
      403,
    );
    const first = await admin("/register", {
      ...profile,
      bootstrapPassword: "almox",
    });
    assert.equal(first.status, 201);
    const owner = (await first.json()).user;
    assert.equal(
      (await admin("/admin/login", { matricula: "0001", password })).status,
      204,
    );
    assert.equal(owner.isAdmin, true);
    assert.equal(owner.matricula, "0001");
    assert.equal((await legacy("/api/state")).status, 401);
    assert.equal(
      (await anonymous("/login", { password: "almox" })).status,
      401,
    );
    const config = await (await anonymous("/api/auth/config")).json();
    assert.equal(config.registrationMode, "approval");
    assert.equal(config.passwordMinLength, 8);
    assert.equal(config.roles.length, 5);
    assert.equal(config.roles[4].label, "Coorporativo");
    const candidate = {
      nome: "Ana",
      sobrenome: "D'Ávila",
      matricula: "a-002",
      cargo: "warehouse_clerk",
      password: "Teste8@A",
    };
    const tooShort = await anonymous("/register", { ...candidate, password: "Teste7A" });
    assert.equal(tooShort.status, 422);
    assert.match((await tooShort.json()).fields.password, /8 a 128/);
    assert.equal(
      (await anonymous("/register", { ...candidate, isAdmin: true })).status,
      422,
    );
    assert.equal(
      (await anonymous("/register", { ...candidate, matricula: "' OR 1=1--" }))
        .status,
      422,
    );
    assert.equal(
      (
        await anonymous("/register", {
          ...candidate,
          nome: "<script>alert(1)</script>",
        })
      ).status,
      422,
    );
    const registration = await anonymous("/register", candidate);
    assert.equal(registration.status, 201);
    assert.equal(registration.headers.get("set-cookie"), null);
    const person = (await registration.json()).user;
    assert.equal(person.status, "pending");
    assert.equal(person.isAdmin, false);
    assert.equal(person.matricula, "A-002");
    assert.equal((await anonymous("/register", candidate)).status, 409);
    assert.equal(
      (await staff("/login", { matricula: "a-002", password: candidate.password })).status,
      403,
    );
    assert.equal((await staff("/api/state")).status, 401);
    assert.equal((await anonymous("/api/admin/users")).status, 401);
    const sql = await (
      await admin(
        "/api/admin/users?q=" +
          encodeURIComponent("' UNION SELECT * FROM users;--"),
      )
    ).json();
    assert.equal(sql.total, 0);
    const update = (details, values = {}) => ({
      version: details.user.version,
      status: details.user.status,
      cargo: details.user.cargo,
      isAdmin: details.user.isAdmin,
      overrides: details.overrides,
      ...values,
    });
    let detail = await (await admin("/api/admin/users/" + person.id)).json();
    let changed = await admin(
      "/api/admin/users/" + person.id,
      update(detail, { status: "active" }),
    );
    assert.equal(changed.status, 200);
    detail = await changed.json();
    assert.equal(
      (await staff("/login", { matricula: "a-002", password: candidate.password })).status,
      204,
    );
    assert.equal((await staff("/api/admin/users")).status, 401);
    const roleConfig = await (await admin("/api/admin/roles")).json();
    let role = roleConfig.roles.find((r) => r.id === "warehouse_clerk");
    const restricted = {
      ...role.permissions,
      "inventory.write": false,
      "receipts.import": false,
      "settings.write": false,
      "backup.restore": false,
    };
    assert.equal(
      (
        await admin("/api/admin/roles/" + role.id, {
          version: role.version,
          permissions: restricted,
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await admin("/api/admin/roles/" + role.id, {
          version: role.version,
          permissions: restricted,
        })
      ).status,
      409,
    );
    const snapshot = await staff("/api/state");
    const inventory = await snapshot.json(),
      revision = Number(snapshot.headers.get("x-hsb-revision"));
    const op = {
      id: crypto.randomUUID(),
      revision,
      code: inventory.items[0].code,
      mode: "entry",
      amount: 1,
      day: saoPauloDay(),
      actor: { id: owner.id },
    };
    assert.equal((await staff("/api/movements", op)).status, 403);
    const empty = { items: [], receipts: [], audit: [], batches: [] };
    assert.equal(
      (
        await staff("/api/state", {
          revision,
          delta: { ...empty, settings: inventory.settings },
        })
      ).status,
      403,
    );
    assert.equal(
      (await staff("/api/state", { revision, restore: inventory })).status,
      403,
    );
    assert.equal(
      (
        await staff("/api/state", {
          revision,
          delta: { ...empty, receipts: [{ code: op.code }] },
        })
      ).status,
      403,
    );
    changed = await admin(
      "/api/admin/users/" + person.id,
      update(detail, { overrides: { "inventory.write": true } }),
    );
    assert.equal(changed.status, 200);
    detail = await changed.json();
    assert.equal((await staff("/api/movements", op)).status, 200);
    const state = await (await staff("/api/state")).json();
    assert.equal(state.audit.at(-1).actor.id, person.id);
    assert.notEqual(state.audit.at(-1).actor.id, owner.id);
    changed = await admin(
      "/api/admin/users/" + person.id,
      update(detail, { overrides: { "inventory.read": false } }),
    );
    assert.equal(changed.status, 200);
    detail = await changed.json();
    assert.equal((await staff("/api/state")).status, 403);
    assert.equal((await staff("/api/me")).status, 200);
    assert.equal(
      (
        await admin("/api/admin/users/" + owner.id, {
          version: owner.version,
          status: "disabled",
          cargo: owner.cargo,
          isAdmin: false,
          overrides: {},
        })
      ).status,
      422,
    );
    changed = await admin(
      "/api/admin/users/" + person.id,
      update(detail, { status: "disabled" }),
    );
    detail = await changed.json();
    assert.equal((await staff("/api/me")).status, 401);
    changed = await admin(
      "/api/admin/users/" + person.id,
      update(detail, { status: "active", overrides: {} }),
    );
    detail = await changed.json();
    assert.equal((await staff("/api/me")).status, 401);
    assert.equal(
      (await staff("/login", { matricula: "a-002", password: candidate.password })).status,
      204,
    );
    // A request authenticated before logout must not finish a write afterwards.
    changed = await admin(
      "/api/admin/users/" + person.id,
      update(detail, { overrides: { "inventory.write": true } }),
    );
    detail = await changed.json();
    const heldState = await staff("/api/state"),
      heldRev = Number(heldState.headers.get("x-hsb-revision"));
    const heldBody = JSON.stringify({
      ...op,
      id: crypto.randomUUID(),
      revision: heldRev,
    });
    let heldRequest;
    const heldResult = new Promise((resolve, reject) => {
      heldRequest = httpRequest(
        base + "/api/movements",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-HSB-Request": "1",
            Cookie: staff.cookie(),
            "Content-Length": Buffer.byteLength(heldBody),
          },
        },
        (r) => {
          r.resume();
          r.on("end", () => resolve(r.statusCode));
        },
      );
      heldRequest.on("error", reject);
      heldRequest.write(heldBody.slice(0, 1));
    });
    await new Promise((r) => setTimeout(r, 150));
    assert.equal((await staff("/logout", {})).status, 204);
    heldRequest.end(heldBody.slice(1));
    assert.equal(await heldResult, 403);
    assert.equal(
      (await staff("/login", { matricula: "a-002", password: candidate.password })).status,
      204,
    );
    const second = client();
    assert.equal(
      (await second("/login", { matricula: "a-002", password: candidate.password })).status,
      204,
    );
    assert.equal(
      (
        await staff("/api/me/password", {
          currentPassword: "errada",
          newPassword: password + " nova",
        })
      ).status,
      403,
    );
    assert.equal((await staff("/api/me")).status, 200);
    assert.equal(
      (
        await staff("/api/me/password", {
          currentPassword: candidate.password,
          newPassword: password + " nova",
        })
      ).status,
      204,
    );
    assert.equal((await second("/api/me")).status, 401);
    assert.equal((await staff("/api/me")).status, 200);
    assert.equal(
      (await second("/login", { matricula: "a-002", password: candidate.password })).status,
      401,
    );
    assert.equal(
      (
        await second("/login", {
          matricula: "a-002",
          password: password + " nova",
        })
      ).status,
      204,
    );
    for (let i = 0; i < 12; i++)
      assert.equal(
        (await anonymous("/login", { matricula: "inexistente", password }))
          .status,
        401,
      );
    const throttled = await anonymous("/login", {
      matricula: "inexistente",
      password,
    });
    assert.equal(throttled.status, 429);
    assert.ok(throttled.headers.get("retry-after"));
    await stop();
    await start();
    assert.equal((await admin("/api/me")).status, 200);
    assert.equal((await staff("/api/me")).status, 200);
    const db = new DatabaseSync(join(dir, "supply.sqlite"));
    const users = db.prepare("SELECT password_hash FROM users").all();
    assert.equal(users.length, 2);
    assert.notEqual(users[0].password_hash, users[1].password_hash);
    for (const row of users) {
      assert.ok(row.password_hash.startsWith("scrypt$32768$8$3$"));
      assert.ok(!row.password_hash.includes(password));
    }
    assert.equal(
      db
        .prepare("SELECT user_id FROM operation_authors WHERE revision=?")
        .get(revision + 1).user_id,
      person.id,
    );
    db.close();
    assert.ok(
      !JSON.stringify(
        await (await admin("/api/admin/users?status=active")).json(),
      ).includes("password_hash"),
    );
  } finally {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
