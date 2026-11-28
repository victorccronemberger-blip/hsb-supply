import express from "express";
import compression from "compression";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdirSync } from "node:fs";
import { resolve, join, dirname, isAbsolute } from "node:path";
import { randomBytes, timingSafeEqual, scrypt } from "node:crypto";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { validBackup } from "./validate.js";
import { planReceipts } from "./public/receipt-rules.js";
import { applyMovement } from "./movement-rules.js";

const root = dirname(fileURLToPath(import.meta.url));
// On Hostinger, releases rotate under hbuilds. Keep the database outside all releases and public_html.
const hosting = root.match(/^(.*\/domains\/[^/]+)\/hbuilds(?:\/|$)/);
const dataDir =
  process.env.HSB_DATA_DIR || (hosting && join(hosting[1], ".hsb-supply"));
if (!dataDir || !isAbsolute(dataDir))
  throw Error("Configure HSB_DATA_DIR com um diretório persistente absoluto.");
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const db = new DatabaseSync(join(dataDir, "supply.sqlite"));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS inventory (id INTEGER PRIMARY KEY, rev INTEGER NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);`);
db.exec(
  "CREATE TABLE IF NOT EXISTS restore_backups (revision INTEGER PRIMARY KEY, saved_at TEXT NOT NULL, body TEXT NOT NULL)",
);
db.exec(
  "CREATE TABLE IF NOT EXISTS movement_requests (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, result TEXT NOT NULL)",
);
const initial = readFileSync(join(root, "private/initial.json"), "utf8");
db.exec("BEGIN IMMEDIATE");
try {
  if (
    !db
      .prepare("PRAGMA table_info(inventory)")
      .all()
      .some((column) => column.name === "updated_at")
  )
    db.exec("ALTER TABLE inventory ADD COLUMN updated_at TEXT");
  db.prepare(
    "INSERT OR IGNORE INTO inventory (id,rev,body) VALUES (1,1,?)",
  ).run(initial);
  db.exec("COMMIT");
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
}
const one = db.prepare(
  "SELECT rev,body,updated_at AS updatedAt FROM inventory WHERE id=1",
);
const revisionInfo = db.prepare(
  "SELECT rev,updated_at AS updatedAt FROM inventory WHERE id=1",
);
const update = db.prepare(
  "UPDATE inventory SET rev=rev+1,body=?,updated_at=? WHERE id=1 AND rev=?",
);
const fields = new Set([
  "s",
  "sd",
  "st",
  "source",
  "f",
  "fd",
  "ft",
  "fsource",
  "manual",
  "monitor",
  "sCountDay",
  "fCountDay",
]);
const appendKeys = ["receipts", "audit", "batches"];
function applyChanges(state, delta) {
  if (!delta || !Array.isArray(delta.items) || !Array.isArray(delta.receipts))
    throw Error("Lançamento incompleto.");
  const at = new Date().toISOString();
  const byCode = new Map(state.items.map((item) => [item.code, item]));
  const plan = planReceipts(state.items, state.receipts, delta.receipts, at);
  if (plan.receipts.length !== delta.receipts.length)
    throw Error("Recebimento já importado.");
  const seen = new Set();
  for (const { code, values } of delta.items) {
    const item = byCode.get(code);
    if (
      !item ||
      !values ||
      seen.has(code) ||
      Object.keys(values).some((key) => !fields.has(key))
    )
      throw Error("Material inválido.");
    seen.add(code);
    const receiptItem = plan.changed.get(code);
    if (receiptItem) {
      for (const key of [
        "s",
        "f",
        "sd",
        "fd",
        "source",
        "fsource",
        "sCountDay",
        "fCountDay",
      ])
        if (key in values && values[key] !== receiptItem[key])
          throw Error("Cálculo da entrada incompatível.");
      continue;
    }
    for (const [field, dateField, timeField, sourceField] of [
      ["s", "sd", "st", "source"],
      ["f", "fd", "ft", "fsource"],
    ]) {
      if (
        ![field, dateField, timeField, sourceField, field + "CountDay"].some(
          (key) => key in values,
        )
      )
        continue;
      const value = field in values ? values[field] : item[field];
      const date = dateField in values ? values[dateField] : item[dateField];
      if (
        value !== null &&
        (!date || (item[dateField] && date < item[dateField]))
      )
        throw Error("Contagem anterior à referência atual.");
      values[field + "CountDay"] =
        value === null
          ? new Intl.DateTimeFormat("en-CA", {
              timeZone: "America/Sao_Paulo",
              year: "numeric",
              month: "2-digit",
              day: "2-digit",
            }).format(new Date())
          : date;
      values[timeField] = at;
      values[sourceField] = value === null && field === "s" ? null : "Manual";
    }
    Object.assign(item, values);
  }
  for (const [code, item] of plan.changed)
    Object.assign(byCode.get(code), item);
  for (const key of appendKeys) {
    if (!Array.isArray(delta[key])) throw Error("Histórico inválido.");
    if (key === "receipts") state.receipts.push(...plan.receipts);
    else if (key === "audit")
      state.audit.push(
        ...delta.audit
          .filter(
            (event) =>
              !["Entrada de recebimento", "Revisão de recebimento"].includes(
                event.action,
              ),
          )
          .map((event) => ({ ...event, at })),
        ...plan.audit,
      );
    else
      state[key].push(...delta[key].map((batch) => ({ ...batch, loaded: at })));
  }
  if (delta.settings) state.settings = delta.settings;
  return state;
}
const app = express();
app.disable("x-powered-by");
app.use(compression());
app.use((req, res, next) => {
  const origin = req.get("origin");
  if (
    origin === "https://cyara.com.br" ||
    origin === "https://www.cyara.com.br"
  ) {
    res.vary("Origin");
    res.set("Access-Control-Allow-Origin", origin);
    res.set("Access-Control-Allow-Credentials", "true");
    res.set(
      "Access-Control-Expose-Headers",
      "X-HSB-Revision, X-HSB-Updated-At",
    );
    if (req.method === "OPTIONS") {
      res.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.set("Access-Control-Allow-Headers", "Content-Type, X-HSB-Request");
      return res.sendStatus(204);
    }
  }
  next();
});

app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    "Cache-Control": "no-store",
  });
  if (!["GET", "HEAD"].includes(req.method) && req.get("x-hsb-request") !== "1")
    return res.sendStatus(403);
  next();
});
app.get("/health", (_, res) =>
  res.json({
    service: "hsb-supply",
    status: "ok",
    rulesVersion: 2,
    miniappVersion: 1,
  }),
);
app.use(
  "/assets",
  express.static(join(root, "public"), { index: false, maxAge: "1h" }),
);
app.get("/", (_, res) => res.sendFile(join(root, "login.html")));
const hash =
  process.env.HSB_PASSWORD_HASH ||
  readFileSync(join(root, "private/access.hash"), "utf8").trim();
const [salt, stored] = hash.split(".");
if (!salt || !/^[0-9a-f]{128}$/.test(stored || ""))
  throw Error("Verificador de acesso inválido.");
const deriveKey = promisify(scrypt);
const attempts = new Map();
const sessionAge = 12 * 3600 * 1000;
const clock = () => Date.now();
const tokenFor = (req) =>
  (req.headers.cookie || "").match(
    /(?:^|;\s*)hsb=([0-9a-f]{64})(?:;|$)/,
  )?.[1] || "";
const digestSession = (token) =>
  createHash("sha256").update(token).digest("hex");
import { createHash } from "node:crypto";
const local = process.env.HSB_LOCAL_HTTP === "1";
const cookie = {
  httpOnly: true,
  secure: !local,
  sameSite: "strict",
  path: "/",
};
app.post("/login", express.json({ limit: "2kb" }), async (req, res) => {
  const id = req.socket.remoteAddress || "";
  const timestamp = clock();
  for (const [key, bucket] of attempts)
    if (bucket.until <= timestamp) attempts.delete(key);
  const bucket = attempts.get(id) || { count: 0, until: timestamp + 600000 };
  if (bucket.count >= 15) return res.sendStatus(429);
  bucket.count++;
  attempts.set(id, bucket);
  const password = req.body?.password;
  if (typeof password !== "string" || password.length > 256)
    return res.sendStatus(400);
  if (
    !timingSafeEqual(
      await deriveKey(password, salt, 64),
      Buffer.from(stored, "hex"),
    )
  )
    return res.sendStatus(401);
  attempts.delete(id);
  const token = randomBytes(32).toString("hex");
  db.prepare("DELETE FROM sessions WHERE expires<=?").run(timestamp);
  db.prepare("INSERT INTO sessions VALUES (?,?)").run(
    digestSession(token),
    timestamp + sessionAge,
  );
  res.cookie("hsb", token, { ...cookie, maxAge: sessionAge }).sendStatus(204);
});
app.use((req, res, next) => {
  if (
    db
      .prepare("SELECT 1 FROM sessions WHERE token=? AND expires>?")
      .get(digestSession(tokenFor(req)), clock())
  )
    return next();
  if (req.path === "/app") return res.redirect("/");
  res.sendStatus(401);
});
app.post("/logout", (req, res) => {
  db.prepare("DELETE FROM sessions WHERE token=?").run(
    digestSession(tokenFor(req)),
  );
  res.clearCookie("hsb", cookie).sendStatus(204);
});
app.get("/app", (_, res) => res.sendFile(join(root, "app.html")));
app.get("/api/state", (_, res) => {
  const { rev, body, updatedAt } = one.get();
  if (updatedAt !== null) res.set("X-HSB-Updated-At", updatedAt);
  res.set("X-HSB-Revision", String(rev)).type("json").send(body);
});
app.get("/api/revision", (_, res) => res.json(revisionInfo.get()));
app.post("/api/state", express.json({ limit: "100mb" }), (req, res) => {
  const { revision, delta, restore } = req.body || {};
  const current = one.get();
  if (revision !== current.rev) return res.sendStatus(409);
  let state;
  try {
    state = restore || applyChanges(JSON.parse(current.body), delta);
    if (!validBackup(state)) return res.sendStatus(422);
  } catch {
    return res.sendStatus(422);
  }
  const updatedAt = new Date().toISOString();
  db.exec("BEGIN IMMEDIATE");
  try {
    if (restore)
      db.prepare("INSERT OR IGNORE INTO restore_backups VALUES (?,?,?)").run(
        revision,
        updatedAt,
        current.body,
      );
    if (!update.run(JSON.stringify(state), updatedAt, revision).changes) {
      db.exec("ROLLBACK");
      return res.sendStatus(409);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  res.json({ revision: revision + 1, updatedAt });
});
app.post("/api/movements", express.json({ limit: "10kb" }), (req, res) => {
  const operation = req.body;
  if (
    !operation ||
    typeof operation.id !== "string" ||
    !/^[a-f0-9-]{36}$/i.test(operation.id)
  )
    return res
      .status(422)
      .json({ message: "Identificador do lançamento inválido." });
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(operation))
    .digest("hex");
  const previous = db
    .prepare("SELECT fingerprint,result FROM movement_requests WHERE id=?")
    .get(operation.id);
  if (previous)
    return previous.fingerprint === fingerprint
      ? res.type("json").send(previous.result)
      : res
          .status(409)
          .json({ message: "Esse identificador pertence a outro lançamento." });
  const current = one.get();
  if (operation.revision !== current.rev)
    return res
      .status(409)
      .json({
        message:
          "Outro aparelho atualizou o estoque. Confira os saldos e tente novamente.",
      });
  const at = new Date().toISOString();
  let state;
  try {
    state = applyMovement(JSON.parse(current.body), operation, at);
    if (!validBackup(state)) throw Error("Estado incompatível com o cadastro.");
  } catch (error) {
    return res.status(422).json({ message: error.message });
  }
  const result = JSON.stringify({ revision: current.rev + 1, updatedAt: at });
  db.exec("BEGIN IMMEDIATE");
  try {
    if (!update.run(JSON.stringify(state), at, current.rev).changes) {
      db.exec("ROLLBACK");
      return res.sendStatus(409);
    }
    db.prepare("INSERT INTO movement_requests VALUES (?,?,?)").run(
      operation.id,
      fingerprint,
      result,
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  res.type("json").send(result);
});
app.use((err, req, res, next) => res.sendStatus(err.status || 500));
app.listen(Number(process.env.PORT || 3000), local ? "127.0.0.1" : "0.0.0.0");
