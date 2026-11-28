import express from "express";
import compression from "compression";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdirSync } from "node:fs";
import { resolve, join, dirname, isAbsolute } from "node:path";
import { randomBytes, timingSafeEqual, scrypt } from "node:crypto";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { validBackup } from "./validate.js";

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
const initial = readFileSync(join(root, "private/initial.json"), "utf8");
db.exec("BEGIN IMMEDIATE");
try {
  if (!db.prepare("PRAGMA table_info(inventory)").all().some(column => column.name === "updated_at"))
    db.exec("ALTER TABLE inventory ADD COLUMN updated_at TEXT");
  db.prepare("INSERT OR IGNORE INTO inventory (id,rev,body) VALUES (1,1,?)").run(initial);
  db.exec("COMMIT");
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
}
const one = db.prepare("SELECT rev,body,updated_at AS updatedAt FROM inventory WHERE id=1");
const revisionInfo = db.prepare("SELECT rev,updated_at AS updatedAt FROM inventory WHERE id=1");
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
]);
const appendKeys = ["receipts", "audit", "batches"];
function applyChanges(state, delta) {
  if (!delta || !Array.isArray(delta.items))
    throw Error("Lançamento incompleto.");
  const byCode = new Map(state.items.map((item) => [item.code, item]));
  for (const { code, values } of delta.items) {
    const item = byCode.get(code);
    if (!item || !values || Object.keys(values).some((key) => !fields.has(key)))
      throw Error("Material inválido.");
    Object.assign(item, values);
  }
  for (const key of appendKeys) {
    if (!Array.isArray(delta[key])) throw Error("Histórico inválido.");
    state[key] = state[key].concat(delta[key]);
  }
  if (delta.settings) state.settings = delta.settings;
  return state;
}
const app = express();
app.disable("x-powered-by");
app.use(compression());
app.use((req, res, next) => {
  const origin = req.get("origin");
  if (origin === "https://cyara.com.br" || origin === "https://www.cyara.com.br") {
    res.vary("Origin");
    res.set("Access-Control-Allow-Origin", origin);
    res.set("Access-Control-Allow-Credentials", "true");
    res.set("Access-Control-Expose-Headers", "X-HSB-Revision, X-HSB-Updated-At");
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
  res.json({ service: "hsb-supply", status: "ok" }),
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
app.get("/api/revision", (_, res) =>
  res.json(revisionInfo.get()),
);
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
  if (!update.run(JSON.stringify(state), updatedAt, revision).changes)
    return res.sendStatus(409);
  res.json({ revision: revision + 1, updatedAt });
});
app.use((err, req, res, next) => res.sendStatus(err.status || 500));
app.listen(Number(process.env.PORT || 3000), local ? "127.0.0.1" : "0.0.0.0");
