import {
  randomBytes,
  randomUUID,
  createHash,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import express from "express";
import { provisionAdmin } from "./admin-seed.js";

export const ROLES = Object.freeze([
  { id: "supply_assistant", label: "Aux. De Suprimentos" },
  { id: "warehouse_clerk", label: "Almoxarife" },
  { id: "coordinator", label: "Coordenador" },
  { id: "supervisor", label: "Supervisor" },
  { id: "corporate", label: "Coorporativo" },
]);
export const PASSWORD_MIN = 8,
  PASSWORD_MAX = 128;
export const PERMISSIONS = Object.freeze([
  { id: "inventory.read", label: "Consultar estoque, histórico e relatórios" },
  {
    id: "inventory.write",
    label: "Alterar saldos, consumos e lançamentos em lote",
  },
  { id: "receipts.import", label: "Importar espelhos de recebimento" },
  { id: "settings.write", label: "Alterar parâmetros do sistema" },
  { id: "backup.restore", label: "Restaurar backups de estoque" },
]);
const derive = promisify(scrypt),
  cost = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
let activeHashes = 0;
const queue = [];
async function hashWork(password, salt, options = cost) {
  if (activeHashes >= 2) {
    if (queue.length >= 48)
      throw Object.assign(
        Error("Servidor ocupado. Tente novamente em instantes."),
        { status: 503, retryAfter: 2 },
      );
    await new Promise((resolve) => queue.push(resolve));
  } else activeHashes++;
  try {
    return await derive(password, salt, 64, options);
  } finally {
    if (queue.length) queue.shift()();
    else activeHashes--;
  }
}
export async function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  return [
    "scrypt",
    cost.N,
    cost.r,
    cost.p,
    salt,
    (await hashWork(password, salt)).toString("hex"),
  ].join("$");
}
export async function verifyPassword(password, encoded) {
  const [kind, n, r, p, salt, hash] = String(encoded).split("$");
  if (
    kind !== "scrypt" ||
    Number(n) !== cost.N ||
    Number(r) !== cost.r ||
    Number(p) !== cost.p ||
    !/^[a-f0-9]{32}$/.test(salt) ||
    !/^[a-f0-9]{128}$/.test(hash)
  )
    return false;
  return timingSafeEqual(
    await hashWork(password, salt),
    Buffer.from(hash, "hex"),
  );
}
const digest = (value) => createHash("sha256").update(value).digest("hex");
const problem = (status, message, fields) =>
  Object.assign(Error(message), { status, fields });
export function validateUser(body) {
  const errors = {};
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw problem(422, "Confira os dados do cadastro.");
  if (
    Object.keys(body).some(
      (key) =>
        ![
          "nome",
          "sobrenome",
          "cargo",
          "matricula",
          "password",
          "bootstrapPassword",
        ].includes(key),
    )
  )
    throw problem(422, "O cadastro contém campos não permitidos.");
  const clean = (value) =>
    typeof value === "string"
      ? value.normalize("NFC").trim().replace(/\s+/gu, " ")
      : "";
  const nome = clean(body.nome),
    sobrenome = clean(body.sobrenome),
    matricula =
      typeof body.matricula === "string"
        ? body.matricula.trim().toUpperCase()
        : "";
  if (
    nome.length < 1 ||
    nome.length > 60 ||
    !/^\p{L}[\p{L}\p{M} '\u2019-]*$/u.test(nome)
  )
    errors.nome = "Informe um nome válido de até 60 caracteres.";
  if (
    sobrenome.length < 1 ||
    sobrenome.length > 100 ||
    !/^\p{L}[\p{L}\p{M} '\u2019-]*$/u.test(sobrenome)
  )
    errors.sobrenome = "Informe um sobrenome válido de até 100 caracteres.";
  if (!/^[A-Z0-9][A-Z0-9._-]{1,31}$/.test(matricula))
    errors.matricula =
      "Use de 2 a 32 letras, números, ponto, hífen ou sublinhado.";
  if (!ROLES.some((role) => role.id === body.cargo))
    errors.cargo = "Selecione um dos cargos disponíveis.";
  if (
    typeof body.password !== "string" ||
    [...body.password].length < PASSWORD_MIN ||
    [...body.password].length > PASSWORD_MAX ||
    /^\s+$/.test(body.password) ||
    /^(.)\1+$/su.test(body.password) ||
    /(.)\1{14}/u.test(body.password) ||
    body.password.includes("\0")
  )
    errors.password =
      `Use uma senha de ${PASSWORD_MIN} a ${PASSWORD_MAX} caracteres, sem repetições previsíveis.`;
  if (Object.keys(errors).length)
    throw problem(422, "Confira os campos indicados.", errors);
  return {
    nome,
    sobrenome,
    matricula,
    cargo: body.cargo,
    password: body.password,
  };
}
export function publicUser(row) {
  return row
    ? {
        id: row.id,
        nome: row.given_name,
        sobrenome: row.family_name,
        matricula: row.matricula,
        cargo: row.role_id,
        cargoNome: ROLES.find((role) => role.id === row.role_id)?.label,
        status: row.status,
        isAdmin: !!row.is_admin,
        mustChangePassword: !!row.must_change_password,
        version: row.version,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        lastLoginAt: row.last_login_at,
      }
    : null;
}
export const actorFor = (req) =>
  req.user
    ? {
        id: req.user.id,
        nome: req.user.given_name + " " + req.user.family_name,
        matricula: req.user.matricula,
        cargo: req.user.role_id,
      }
    : null;

export function installAuth(app, db, { bootstrapHash, local, adminSeed }) {
  db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS roles (id TEXT PRIMARY KEY,label TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1);
 CREATE TABLE IF NOT EXISTS users (
 id TEXT PRIMARY KEY,given_name TEXT NOT NULL,family_name TEXT NOT NULL,matricula TEXT NOT NULL UNIQUE,
 role_id TEXT NOT NULL REFERENCES roles(id),password_hash TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','active','rejected','disabled')),
 is_admin INTEGER NOT NULL DEFAULT 0 CHECK(is_admin IN (0,1)),version INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL,updated_at TEXT NOT NULL,password_changed_at TEXT NOT NULL,last_login_at TEXT,created_by TEXT REFERENCES users(id));
 CREATE TABLE IF NOT EXISTS auth_limits (key TEXT PRIMARY KEY,count INTEGER NOT NULL,until INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS auth_events (id INTEGER PRIMARY KEY,at TEXT NOT NULL,actor_id TEXT,subject_id TEXT,action TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS role_permissions (role_id TEXT NOT NULL REFERENCES roles(id),permission TEXT NOT NULL,allowed INTEGER NOT NULL CHECK(allowed IN (0,1)),PRIMARY KEY(role_id,permission));
 CREATE TABLE IF NOT EXISTS user_permissions (user_id TEXT NOT NULL REFERENCES users(id),permission TEXT NOT NULL,allowed INTEGER NOT NULL CHECK(allowed IN (0,1)),PRIMARY KEY(user_id,permission));
 CREATE TABLE IF NOT EXISTS operation_authors (revision INTEGER PRIMARY KEY,user_id TEXT,actor_json TEXT,at TEXT NOT NULL,kind TEXT NOT NULL);`);
  const columns = db.prepare("PRAGMA table_info(sessions)").all();
  if (!columns.some((x) => x.name === "kind"))
    db.exec("ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'app'");
  const userColumns = db.prepare("PRAGMA table_info(users)").all();
  if (!userColumns.some((x) => x.name === "must_change_password"))
    db.exec(
      "ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0",
    );
  if (!userColumns.some((x) => x.name === "temporary_password_expires_at"))
    db.exec("ALTER TABLE users ADD COLUMN temporary_password_expires_at TEXT");
  if (!columns.some((x) => x.name === "user_id"))
    db.exec(
      "ALTER TABLE sessions ADD COLUMN user_id TEXT REFERENCES users(id)",
    );
  if (
    !db
      .prepare("PRAGMA table_info(movement_requests)")
      .all()
      .some((x) => x.name === "user_id")
  )
    db.exec("ALTER TABLE movement_requests ADD COLUMN user_id TEXT");
  for (const role of ROLES) {
    db.prepare("INSERT OR IGNORE INTO roles (id,label) VALUES (?,?)").run(
      role.id,
      role.label,
    );
    for (const permission of PERMISSIONS)
      db.prepare(
        "INSERT OR IGNORE INTO role_permissions(role_id,permission,allowed) VALUES (?,?,1)",
      ).run(role.id, permission.id);
  }
  const countUsers = () =>
    db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  provisionAdmin(db, adminSeed);
  const effective = (user) => {
    if (!user) return {};
    const defaults = Object.fromEntries(
      db
        .prepare(
          "SELECT permission,allowed FROM role_permissions WHERE role_id=?",
        )
        .all(user.role_id)
        .map((x) => [x.permission, !!x.allowed]),
    );
    const overrides = Object.fromEntries(
      db
        .prepare(
          "SELECT permission,allowed FROM user_permissions WHERE user_id=?",
        )
        .all(user.id)
        .map((x) => [x.permission, !!x.allowed]),
    );
    return user.is_admin
      ? Object.fromEntries(PERMISSIONS.map((p) => [p.id, true]))
      : { ...defaults, ...overrides };
  };
  const allowed = (req, permission) => {
    if (!liveSession(req)) return false;
    const user = req.user
      ? db
          .prepare(
            "SELECT * FROM users WHERE id=? AND status='active' AND must_change_password=0",
          )
          .get(req.user.id)
      : null;
    return user
      ? !!user.is_admin || !!effective(user)[permission]
      : !!req.bootstrap && countUsers() === 0;
  };
  const requirePermission = (req, res, permission) => {
    if (allowed(req, permission)) return true;
    res.status(403).json({ message: "Seu acesso não permite esta operação." });
    return false;
  };
  const admin = (req) => {
    if (
      !liveSession(req) ||
      !req.user ||
      !db
        .prepare(
          "SELECT 1 FROM users WHERE id=? AND status='active' AND is_admin=1 AND must_change_password=0",
        )
        .get(req.user.id)
    )
      throw problem(403, "Acesso exclusivo da administração.");
  };
  const [bootstrapSalt, bootstrapStored] = bootstrapHash.split(".");
  if (!bootstrapSalt || !/^[a-f0-9]{128}$/i.test(bootstrapStored || ""))
    throw Error("Verificador de implantação inválido.");
  const dummy = [
    "scrypt",
    cost.N,
    cost.r,
    cost.p,
    randomBytes(16).toString("hex"),
    randomBytes(64).toString("hex"),
  ].join("$");
  const cookie = {
    httpOnly: true,
    secure: !local,
    sameSite: "strict",
    path: "/",
  };
  const adminScope = (req) =>
    req.originalUrl.startsWith("/api/admin/") || req.path === "/admin/login";
  const sessionKind = (req) => (adminScope(req) ? "admin" : "app");
  const cookieName = (req) => (adminScope(req) ? "cyara_admin" : "hsb");
  const tokenFor = (req) =>
    (req.headers.cookie || "").match(
      new RegExp("(?:^|;\\s*)" + cookieName(req) + "=([a-f0-9]{64})(?:;|$)"),
    )?.[1] || "";
  const liveSession = (req) =>
    !!db
      .prepare("SELECT 1 FROM sessions WHERE token=? AND expires>? AND kind=?")
      .get(digest(tokenFor(req)), Date.now(), sessionKind(req));
  const event = (action, actor, subject) =>
    db
      .prepare(
        "INSERT INTO auth_events(at,actor_id,subject_id,action) VALUES (?,?,?,?)",
      )
      .run(new Date().toISOString(), actor ?? null, subject ?? null, action);
  function limit(key, max, windowMs) {
    const now = Date.now();
    db.prepare("DELETE FROM auth_limits WHERE until<=?").run(now);
    const id = digest(key),
      bucket = db
        .prepare("SELECT count,until FROM auth_limits WHERE key=?")
        .get(id);
    if (bucket && bucket.count >= max)
      throw Object.assign(
        problem(
          429,
          "Muitas tentativas. Aguarde alguns minutos e tente novamente.",
        ),
        { retryAfter: Math.ceil((bucket.until - now) / 1000) },
      );
    db.prepare(
      "INSERT INTO auth_limits(key,count,until) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1",
    ).run(id, now + windowMs);
  }
  function openSession(req, res, userId) {
    const token = randomBytes(32).toString("hex"),
      user = userId
        ? db
            .prepare(
              "SELECT must_change_password,temporary_password_expires_at FROM users WHERE id=?",
            )
            .get(userId)
        : null,
      age = user?.must_change_password
        ? Math.max(
            1,
            Math.min(
              12 * 60 * 60 * 1000,
              Date.parse(user.temporary_password_expires_at) - Date.now(),
            ),
          )
        : 12 * 60 * 60 * 1000;
    db.prepare("DELETE FROM sessions WHERE expires<=? OR token=?").run(
      Date.now(),
      digest(tokenFor(req)),
    );
    db.prepare(
      "INSERT INTO sessions(token,expires,user_id,kind) VALUES (?,?,?,?)",
    ).run(digest(token), Date.now() + age, userId, sessionKind(req));
    res.cookie(cookieName(req), token, { ...cookie, maxAge: age });
  }
  const wrapper = (fn) => async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (!error.status) return next(error);
      if (error.retryAfter) res.set("Retry-After", String(error.retryAfter));
      res.status(error.status).json({
        message: error.message,
        ...(error.fields ? { fields: error.fields } : {}),
      });
    }
  };
  const json = express.json({ limit: "8kb", strict: true });
  app.use((req, res, next) => {
    const session = db
      .prepare(
        "SELECT user_id FROM sessions WHERE token=? AND expires>? AND kind=?",
      )
      .get(digest(tokenFor(req)), Date.now(), sessionKind(req));
    req.user = session?.user_id
      ? db
          .prepare("SELECT * FROM users WHERE id=? AND status='active'")
          .get(session.user_id)
      : null;
    req.bootstrap = !!session && !session.user_id && countUsers() === 0;
    req.permissions = effective(req.user);
    next();
  });
  app.get("/api/auth/config", (_, res) =>
    res.json({
      roles: ROLES,
      hasUsers: countUsers() > 0,
      registrationMode: "approval",
      passwordMinLength: PASSWORD_MIN,
      passwordMaxLength: PASSWORD_MAX,
    }),
  );
  app.post(
    ["/login", "/admin/login"],
    json,
    wrapper(async (req, res) => {
      const password = req.body?.password;
      if (typeof password !== "string" || password.length > 512)
        throw problem(400, "Informe matrícula e senha.");
      const matricula =
        typeof req.body.matricula === "string"
          ? req.body.matricula.trim().toUpperCase()
          : "";
      limit("login:network:" + req.socket.remoteAddress, 120, 15 * 60000);
      limit("login:account:" + matricula, 12, 15 * 60000);
      if (!adminScope(req) && !matricula && countUsers() === 0) {
        const actual = await hashWork(password, bootstrapSalt, {
          N: 16384,
          r: 8,
          p: 1,
          maxmem: 64 * 1024 * 1024,
        });
        if (
          countUsers() !== 0 ||
          !timingSafeEqual(actual, Buffer.from(bootstrapStored, "hex"))
        )
          throw problem(401, "Confira os dados de acesso e tente novamente.");
        openSession(req, res, null);
        return res.sendStatus(204);
      }
      const user = /^[A-Z0-9][A-Z0-9._-]{1,31}$/.test(matricula)
        ? db.prepare("SELECT * FROM users WHERE matricula=?").get(matricula)
        : null;
      const valid = await verifyPassword(
        password,
        user?.password_hash || dummy,
      );
      const currentUser = user
        ? db.prepare("SELECT * FROM users WHERE id=?").get(user.id)
        : null;
      if (
        !valid ||
        !currentUser ||
        currentUser.password_hash !== user.password_hash
      ) {
        event("login_failed", null, user?.id);
        throw problem(401, "Confira matrícula e senha e tente novamente.");
      }
      if (currentUser.status !== "active")
        throw problem(
          403,
          currentUser.status === "pending"
            ? "Seu cadastro aguarda aprovação da administração."
            : "Seu acesso está indisponível. Procure a administração.",
        );
      if (adminScope(req) && !currentUser.is_admin)
        throw problem(403, "Acesso administrativo não autorizado.");
      if (
        currentUser.must_change_password &&
        (!currentUser.temporary_password_expires_at ||
          Date.parse(currentUser.temporary_password_expires_at) <= Date.now())
      )
        throw problem(
          403,
          "A senha temporária expirou. Solicite um novo reset à administração.",
        );
      db.prepare("DELETE FROM auth_limits WHERE key=?").run(
        digest("login:account:" + matricula),
      );
      db.prepare("UPDATE users SET last_login_at=? WHERE id=?").run(
        new Date().toISOString(),
        user.id,
      );
      openSession(req, res, user.id);
      event("login", user.id, user.id);
      res.sendStatus(204);
    }),
  );
  async function createAccount(req, res) {
    const first = countUsers() === 0,
      authenticated = !!req.user;
    limit("register:network:" + req.socket.remoteAddress, 120, 60 * 60000);
    limit(
      "register:matricula:" +
        String(req.body?.matricula || "")
          .slice(0, 80)
          .trim()
          .toUpperCase(),
      6,
      60 * 60000,
    );
    if (first && !req.bootstrap) {
      const password = req.body?.bootstrapPassword;
      if (typeof password !== "string" || password.length > 256)
        throw problem(403, "Informe a chave de implantação da empresa.");
      limit("bootstrap:" + req.socket.remoteAddress, 8, 15 * 60000);
      if (
        !timingSafeEqual(
          await hashWork(password, bootstrapSalt, {
            N: 16384,
            r: 8,
            p: 1,
            maxmem: 64 * 1024 * 1024,
          }),
          Buffer.from(bootstrapStored, "hex"),
        )
      )
        throw problem(403, "Chave de implantação inválida.");
    }
    const values = validateUser(req.body);
    const passwordHash = await hashPassword(values.password),
      now = new Date().toISOString(),
      id = randomUUID();
    db.exec("BEGIN IMMEDIATE");
    try {
      // Recheck after asynchronous hashing so two first-account requests cannot both bootstrap.
      if (first && countUsers() !== 0)
        throw problem(
          409,
          "A implantação já foi concluída. Entre com sua matrícula.",
        );
      if (
        db
          .prepare("SELECT 1 FROM users WHERE matricula=?")
          .get(values.matricula)
      )
        throw problem(409, "Esta matrícula já possui cadastro.", {
          matricula: "Matrícula já cadastrada.",
        });
      db.prepare(
        "INSERT INTO users(id,given_name,family_name,matricula,role_id,password_hash,status,is_admin,created_at,updated_at,password_changed_at,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      ).run(
        id,
        values.nome,
        values.sobrenome,
        values.matricula,
        values.cargo,
        passwordHash,
        first ? "active" : "pending",
        first ? 1 : 0,
        now,
        now,
        now,
        req.user?.id ?? null,
      );
      if (first) db.prepare("DELETE FROM sessions WHERE user_id IS NULL").run();
      event("account_created", req.user?.id ?? id, id);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    if (first && !authenticated) openSession(req, res, id);
    res.status(201).json({
      user: publicUser(db.prepare("SELECT * FROM users WHERE id=?").get(id)),
      signedIn: first && !authenticated,
    });
  }
  app.post("/register", json, wrapper(createAccount));
  app.use((req, res, next) => {
    if (req.user || req.bootstrap) return next();
    if (req.path === "/app") return res.redirect("/");
    res.status(401).json({ message: "Entre para acessar o Cyara." });
  });
  app.get("/api/me", (req, res) =>
    res.json({
      user: publicUser(req.user),
      bootstrap: req.bootstrap,
      permissions: req.permissions,
    }),
  );
  app.get("/api/admin/me", (req, res) => {
    if (!req.user?.is_admin)
      return res
        .status(403)
        .json({ message: "Acesso administrativo não autorizado." });
    res.json({ user: publicUser(req.user), permissions: req.permissions });
  });
  app.use((req, res, next) => {
    if (
      req.user?.must_change_password &&
      ![
        "/api/me/password",
        "/api/admin/password",
        "/logout",
        "/api/admin/logout",
      ].includes(req.path)
    )
      return res
        .status(403)
        .json({
          code: "PASSWORD_CHANGE_REQUIRED",
          message: "Defina uma nova senha antes de continuar.",
        });
    next();
  });
  app.get(
    "/api/admin/users",
    wrapper((req, res) => {
      admin(req);
      const q = String(req.query.q || "")
          .trim()
          .slice(0, 80)
          .replace(/[\\%_]/g, "\\$&"),
        term = "%" + q + "%";
      const offset = Math.max(
        0,
        Math.min(100000, parseInt(req.query.offset) || 0),
      );
      const status = ["pending", "active", "rejected", "disabled"].includes(
        req.query.status,
      )
        ? req.query.status
        : null;
      const where =
        "WHERE (given_name LIKE ? ESCAPE '\\' OR family_name LIKE ? ESCAPE '\\' OR matricula LIKE ? ESCAPE '\\') AND (? IS NULL OR status=?)";
      const params = [term, term, term, status, status];
      const total = db
        .prepare("SELECT COUNT(*) AS n FROM users " + where)
        .get(...params).n;
      const users = db
        .prepare(
          "SELECT id,given_name,family_name,matricula,role_id,status,is_admin,must_change_password,version,created_at,updated_at,last_login_at FROM users " +
            where +
            " ORDER BY created_at DESC,id LIMIT 50 OFFSET ?",
        )
        .all(...params, offset)
        .map(publicUser);
      res.json({ users, total, offset, limit: 50 });
    }),
  );
  const userDetails = (id) => {
    const row = db.prepare("SELECT * FROM users WHERE id=?").get(id);
    if (!row) throw problem(404, "Cadastro não encontrado.");
    return {
      user: publicUser(row),
      permissions: effective(row),
      overrides: Object.fromEntries(
        db
          .prepare(
            "SELECT permission,allowed FROM user_permissions WHERE user_id=?",
          )
          .all(id)
          .map((x) => [x.permission, !!x.allowed]),
      ),
    };
  };
  app.get(
    "/api/admin/users/:id",
    wrapper((req, res) => {
      admin(req);
      res.json(userDetails(req.params.id));
    }),
  );
  app.get(
    "/api/admin/roles",
    wrapper((req, res) => {
      admin(req);
      res.json({
        permissions: PERMISSIONS,
        roles: ROLES.map((role) => ({
          ...role,
          version: db
            .prepare("SELECT version FROM roles WHERE id=?")
            .get(role.id).version,
          permissions: Object.fromEntries(
            db
              .prepare(
                "SELECT permission,allowed FROM role_permissions WHERE role_id=?",
              )
              .all(role.id)
              .map((x) => [x.permission, !!x.allowed]),
          ),
        })),
      });
    }),
  );
  const validatePermissions = (values, complete) => {
    if (
      !values ||
      typeof values !== "object" ||
      Array.isArray(values) ||
      Object.entries(values).some(
        ([key, value]) =>
          !PERMISSIONS.some((p) => p.id === key) || typeof value !== "boolean",
      ) ||
      (complete && PERMISSIONS.some((p) => !Object.hasOwn(values, p.id)))
    )
      throw problem(422, "Permissões inválidas.");
  };
  app.post(
    "/api/admin/roles/:id",
    json,
    wrapper((req, res) => {
      admin(req);
      const id = req.params.id,
        body = req.body;
      if (!ROLES.some((role) => role.id === id))
        throw problem(404, "Cargo não encontrado.");
      validatePermissions(body?.permissions, true);
      if (!Number.isInteger(body.version))
        throw problem(422, "Versão do cargo inválida.");
      db.exec("BEGIN IMMEDIATE");
      try {
        if (
          !db
            .prepare(
              "UPDATE roles SET version=version+1 WHERE id=? AND version=?",
            )
            .run(id, body.version).changes
        )
          throw problem(
            409,
            "Este cargo foi alterado em outra sessão. Atualize antes de salvar.",
          );
        for (const [permission, value] of Object.entries(body.permissions))
          db.prepare(
            "UPDATE role_permissions SET allowed=? WHERE role_id=? AND permission=?",
          ).run(value ? 1 : 0, id, permission);
        event("role_permissions_changed", req.user.id, id);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      res.json({ version: body.version + 1 });
    }),
  );
  app.post(
    "/api/admin/users/:id",
    json,
    wrapper((req, res) => {
      admin(req);
      const body = req.body,
        id = req.params.id;
      if (
        !body ||
        Object.keys(body).some(
          (k) =>
            !["version", "status", "cargo", "isAdmin", "overrides"].includes(k),
        ) ||
        !Number.isInteger(body.version) ||
        !["pending", "active", "rejected", "disabled"].includes(body.status) ||
        !ROLES.some((r) => r.id === body.cargo) ||
        typeof body.isAdmin !== "boolean"
      )
        throw problem(422, "Dados de aprovação inválidos.");
      validatePermissions(body.overrides, false);
      const original = db.prepare("SELECT * FROM users WHERE id=?").get(id);
      if (!original) throw problem(404, "Cadastro não encontrado.");
      if (id === req.user.id && (body.status !== "active" || !body.isAdmin))
        throw problem(
          422,
          "Você não pode suspender nem remover seu próprio acesso administrativo.",
        );
      if (body.isAdmin && body.status !== "active")
        throw problem(422, "Acesso administrativo exige cadastro ativo.");
      db.exec("BEGIN IMMEDIATE");
      try {
        if (
          original.is_admin &&
          original.status === "active" &&
          (!body.isAdmin || body.status !== "active") &&
          db
            .prepare(
              "SELECT COUNT(*) AS n FROM users WHERE status='active' AND is_admin=1",
            )
            .get().n <= 1
        )
          throw problem(422, "Mantenha pelo menos um administrador ativo.");
        if (
          !db
            .prepare(
              "UPDATE users SET status=?,role_id=?,is_admin=?,updated_at=?,version=version+1 WHERE id=? AND version=?",
            )
            .run(
              body.status,
              body.cargo,
              body.isAdmin ? 1 : 0,
              new Date().toISOString(),
              id,
              body.version,
            ).changes
        )
          throw problem(
            409,
            "Este cadastro foi alterado em outra sessão. Atualize antes de salvar.",
          );
        db.prepare("DELETE FROM user_permissions WHERE user_id=?").run(id);
        for (const [permission, value] of Object.entries(body.overrides))
          db.prepare(
            "INSERT INTO user_permissions(user_id,permission,allowed) VALUES (?,?,?)",
          ).run(id, permission, value ? 1 : 0);
        if (body.status !== "active")
          db.prepare("DELETE FROM sessions WHERE user_id=?").run(id);
        if (body.status === "active" && original.status !== "active")
          db.prepare("DELETE FROM auth_limits WHERE key=?").run(
            digest("login:account:" + original.matricula),
          );
        event("account_access_changed", req.user.id, id);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      res.json(userDetails(id));
    }),
  );
  app.post(
    "/api/admin/users/:id/reset-password",
    json,
    wrapper(async (req, res) => {
      admin(req);
      if (req.params.id === req.user.id)
        throw problem(422, "Para sua própria conta, use Alterar senha.");
      if (
        !req.body ||
        Object.keys(req.body).some((k) => k !== "version") ||
        !Number.isInteger(req.body.version)
      )
        throw problem(422, "Versão do cadastro inválida.");
      const target = db
        .prepare("SELECT * FROM users WHERE id=?")
        .get(req.params.id);
      if (!target) throw problem(404, "Cadastro não encontrado.");
      limit("reset:admin:" + req.user.id, 20, 15 * 60000);
      limit("reset:target:" + target.id, 5, 15 * 60000);
      const temporaryPassword = randomBytes(12).toString("base64url"),
        hashed = await hashPassword(temporaryPassword),
        now = new Date().toISOString(),
        expiresAt = new Date(Date.now() + 30 * 60000).toISOString();
      db.exec("BEGIN IMMEDIATE");
      try {
        admin(req);
        if (
          !db
            .prepare(
              "UPDATE users SET password_hash=?,password_changed_at=?,updated_at=?,version=version+1,must_change_password=1,temporary_password_expires_at=? WHERE id=? AND version=?",
            )
            .run(hashed, now, now, expiresAt, target.id, req.body.version)
            .changes
        )
          throw problem(
            409,
            "Este cadastro mudou. Atualize os dados antes de redefinir a senha.",
          );
        db.prepare("DELETE FROM sessions WHERE user_id=?").run(target.id);
        db.prepare("DELETE FROM auth_limits WHERE key=?").run(
          digest("login:account:" + target.matricula),
        );
        event("password_reset", req.user.id, target.id);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      res.json({ ...userDetails(target.id), temporaryPassword, expiresAt });
    }),
  );
  app.post(
    ["/api/me/password", "/api/admin/password"],
    json,
    wrapper(async (req, res) => {
      if (!req.user) throw problem(403, "Conclua seu cadastro individual.");
      if (
        req.user.must_change_password &&
        Date.parse(req.user.temporary_password_expires_at) <= Date.now()
      )
        throw problem(
          403,
          "A senha temporária expirou. Solicite um novo reset.",
        );
      limit("password:" + req.user.id, 8, 15 * 60000);
      const current = req.body?.currentPassword,
        newPassword = req.body?.newPassword;
      if (
        typeof current !== "string" ||
        current.length > 512 ||
        !(await verifyPassword(current, req.user.password_hash))
      )
        throw problem(403, "A senha atual está incorreta.");
      validateUser({
        nome: req.user.given_name,
        sobrenome: req.user.family_name,
        matricula: req.user.matricula,
        cargo: req.user.role_id,
        password: newPassword,
      });
      if (current === newPassword)
        throw problem(422, "Escolha uma senha diferente da atual.");
      const hashed = await hashPassword(newPassword),
        now = new Date().toISOString();
      db.exec("BEGIN IMMEDIATE");
      try {
        // Password may have changed while this request was hashing.
        if (!liveSession(req))
          throw problem(401, "Sua sessão foi encerrada. Entre novamente.");
        const result = db
          .prepare(
            "UPDATE users SET password_hash=?,password_changed_at=?,updated_at=?,version=version+1,must_change_password=0,temporary_password_expires_at=NULL WHERE id=? AND password_hash=? AND status='active'",
          )
          .run(hashed, now, now, req.user.id, req.user.password_hash);
        if (!result.changes)
          throw problem(
            409,
            "A senha foi alterada em outra sessão. Entre novamente.",
          );
        db.prepare("DELETE FROM sessions WHERE user_id=?").run(req.user.id);
        event("password_changed", req.user.id, req.user.id);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      openSession(req, res, req.user.id);
      res.sendStatus(204);
    }),
  );
  app.post(["/logout", "/api/admin/logout"], (req, res) => {
    db.prepare("DELETE FROM sessions WHERE token=?").run(digest(tokenFor(req)));
    event("logout", req.user?.id, req.user?.id);
    res.clearCookie(cookieName(req), cookie).sendStatus(204);
  });
  return {
    allowed,
    requirePermission,
    assertAdmin: admin,
    attentionAssignee(id) {
      const user = db.prepare("SELECT * FROM users WHERE id=? AND status='active'").get(id);
      return user && effective(user)["inventory.read"] ? { id: user.id, name: `${user.given_name} ${user.family_name}` } : null;
    },
    attentionTeam() {
      return db.prepare("SELECT * FROM users WHERE status='active' ORDER BY given_name,family_name,id").all()
        .filter((user) => effective(user)["inventory.read"])
        .map((user) => ({ id: user.id, name: `${user.given_name} ${user.family_name}`,
          cargo: ROLES.find((role) => role.id === user.role_id)?.label }));
    },
    conferenceColleagues(current, selected) {
      const candidates = selected ? [db.prepare("SELECT * FROM users WHERE id=? AND status='active' AND must_change_password=0").get(selected)] :
        db.prepare("SELECT * FROM users WHERE status='active' AND must_change_password=0 ORDER BY given_name,family_name,id").all();
      return candidates.filter((user) => {
        if (!user || user.id === current) return false;
        const permissions = effective(user);
        return permissions["receipts.import"] && permissions["inventory.read"];
      }).map((user) => ({ id: user.id, name: `${user.given_name} ${user.family_name}`,
        cargo: ROLES.find((role) => role.id === user.role_id)?.label }));
    },
    recordAuthor(req, revision, at, kind) {
      db.prepare(
        "INSERT INTO operation_authors(revision,user_id,actor_json,at,kind) VALUES (?,?,?,?,?)",
      ).run(
        revision,
        req.user?.id ?? null,
        JSON.stringify(actorFor(req)),
        at,
        kind,
      );
    },
  };
}
