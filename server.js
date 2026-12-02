import express from "express";
import compression from "compression";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve, join, dirname, isAbsolute } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { validBackup } from "./validate.js";
import { planReceipts, receiptIdentity, receiptResetDay } from "./public/receipt-rules.js";
import { readStockPdf } from "./stock-pdf.js";
import { applyMovement, saoPauloDay } from "./movement-rules.js";
import { installAuth, actorFor } from "./auth.js";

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
function applyChanges(state, delta, actor) {
  if (!delta || !Array.isArray(delta.items) || !Array.isArray(delta.receipts))
    throw Error("Lançamento incompleto.");
  const at = new Date().toISOString();
  const byCode = new Map(state.items.map((item) => [item.code, item]));
  const resetDay = receiptResetDay(state.audit);
  if (resetDay && delta.receipts.some((row) => row?.day < resetDay))
    throw Error("Espelho anterior ao reinício do estoque.");
  const registered = new Set(state.receipts.map(receiptIdentity));
  if (delta.receipts.some((row) => row?.conference === true && registered.has(receiptIdentity(row))))
    throw Error("A conferência já tem um recebimento registrado para esta data, manobra e código.");
  const plan = planReceipts(state.items, state.receipts, delta.receipts, at, { physicalOnly: true });
  if (plan.receipts.some((row) => row.conference === true && row.confirmed > 0 &&
      row.credited.f !== row.confirmed))
    throw Error("A conferência exige crédito integral no saldo físico.");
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
          .map((event) => ({ ...event, at, actor })),
        ...plan.audit.map((event) => ({ ...event, actor })),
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
  const origin = req.get("origin");
  if (
    !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
    origin &&
    ![
      "https://cyara.com.br",
      "https://www.cyara.com.br",
      "https://api.cyara.com.br",
    ].includes(origin) &&
    !(
      process.env.HSB_LOCAL_HTTP === "1" &&
      /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)
    )
  )
    return res.sendStatus(403);
  next();
});
app.get("/health", (_, res) =>
  res.json({
    service: "hsb-supply",
    status: "ok",
    rulesVersion: 2,
    miniappVersion: 1,
    authVersion: 4,
    stockCatalogVersion: 2,
    conferenceWriteVersion: 2,
    stockPdfVersion: 1,
  }),
);
app.use(
  "/assets",
  express.static(join(root, "public"), { index: false, maxAge: "1h" }),
);
app.get("/", (_, res) => res.sendFile(join(root, "login.html")));
const adminSeedPath =
  process.env.HSB_LOCAL_HTTP === "1" && process.env.CYARA_TEST_ADMIN_SEED
    ? resolve(process.env.CYARA_TEST_ADMIN_SEED)
    : join(root, "private/admin-bootstrap.json");
const auth = installAuth(app, db, {
  bootstrapHash:
    process.env.HSB_PASSWORD_HASH ||
    readFileSync(join(root, "private/access.hash"), "utf8").trim(),
  local: process.env.HSB_LOCAL_HTTP === "1",
  adminSeed:
    !(
      process.env.HSB_LOCAL_HTTP === "1" &&
      process.env.CYARA_SKIP_ADMIN_SEED === "1"
    ) && existsSync(adminSeedPath)
      ? JSON.parse(readFileSync(adminSeedPath, "utf8"))
      : undefined,
});
app.get("/app", (_, res) => res.sendFile(join(root, "app.html")));
app.get("/api/state", (req, res) => {
  if (!auth.requirePermission(req, res, "inventory.read")) return;
  const { rev, body, updatedAt } = one.get();
  if (updatedAt !== null) res.set("X-HSB-Updated-At", updatedAt);
  res.set("X-HSB-Revision", String(rev)).type("json").send(body);
});
app.get("/api/revision", (req, res) => {
  if (auth.requirePermission(req, res, "inventory.read"))
    res.json(revisionInfo.get());
});
let pdfBusy = false;
app.post("/api/stock-pdf", (req, res, next) => {
  if (auth.requirePermission(req, res, "inventory.write")) next();
}, express.raw({ type: "application/pdf", limit: "10mb" }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.subarray(0, 5).toString() !== "%PDF-")
    return res.status(422).json({ message: "Selecione um PDF de Saldo de Estoque." });
  if (pdfBusy) return res.status(429).json({ message: "Aguarde a leitura em andamento e tente novamente." });
  pdfBusy = true;
  try {
    const digest = createHash("sha256").update(req.body).digest("hex");
    const { date, pages, balances } = await readStockPdf(req.body);
    const current = one.get();
    const state = JSON.parse(current.body);
    const catalog = new Set(state.items.map((row) => row.code));
    const unknown = [...balances.keys()].filter((code) => !catalog.has(code));
    if (unknown.length)
      return res.status(422).json({ message: `O PDF tem ${unknown.length} códigos fora do cadastro (${unknown.slice(0, 8).join(", ")}). Nenhum saldo foi gravado.` });
    const cleared = state.items.filter((row) => row.s !== null && !balances.has(row.code)).length;
    const already = state.audit.some((event) => event.action === "Importação diária de saldo sistêmico" &&
      event.detail.startsWith(date + " "));
    const preview = { date, pages, items: balances.size, cleared, revision: current.rev, digest, already };
    if (req.query.apply !== "1") return res.json(preview);
    if (!auth.requirePermission(req, res, "inventory.write")) return;
    if (String(current.rev) !== req.query.revision || digest !== req.query.digest)
      return res.status(409).json({ message: "O estoque ou o arquivo mudou. Gere a prévia novamente." });
    if (date !== saoPauloDay() || already)
      return res.status(422).json({ message: already ? "O PDF deste dia já foi gravado." : "Para gravar, use o PDF com a data de hoje." });
    const at = new Date().toISOString();
    for (const row of state.items) {
      const balance = balances.get(row.code);
      if (balance === undefined && row.s === null) continue;
      row.s = balance ?? null;
      row.sd = balance === undefined ? null : date;
      row.st = balance === undefined ? null : at;
      row.source = balance === undefined ? null : "Espelho";
      row.sCountDay = date;
    }
    const actor = actorFor(req);
    state.audit.push({ at, action: "Importação diária de saldo sistêmico", code: "",
      detail: `${date} · ${pages} páginas · ${balances.size} códigos · SHA-256 ${digest}`, actor });
    if (!validBackup(state)) throw Error("O conjunto de saldos não passou na validação do estoque.");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("INSERT OR IGNORE INTO restore_backups VALUES (?,?,?)").run(current.rev, at, current.body);
      if (!update.run(JSON.stringify(state), at, current.rev).changes) {
        db.exec("ROLLBACK");
        return res.status(409).json({ message: "O estoque mudou. Gere a prévia novamente." });
      }
      auth.recordAuthor(req, current.rev + 1, at, "stock-pdf");
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return res.json({ ...preview, revision: current.rev + 1, updatedAt: at });
  } catch (error) {
    return res.status(422).json({ message: error.message || "Não foi possível validar o PDF inteiro." });
  } finally {
    pdfBusy = false;
  }
});
app.post("/api/state", express.json({ limit: "100mb" }), (req, res) => {
  const { revision, delta, restore } = req.body || {};
  if (
    !restore &&
    (!delta ||
      !Array.isArray(delta.items) ||
      !Array.isArray(delta.receipts) ||
      delta.items.some((x) => !x || typeof x.code !== "string"))
  )
    return res.status(422).json({ message: "Lançamento incompleto." });
  if (restore) {
    if (!auth.requirePermission(req, res, "backup.restore")) return;
  } else {
    if (delta?.settings && !auth.requirePermission(req, res, "settings.write"))
      return;
    if (
      delta?.receipts?.length &&
      !auth.requirePermission(req, res, "receipts.import")
    )
      return;
    const receiptCodes = new Set((delta?.receipts || []).map((r) => r.code));
    if (
      delta?.items?.some((item) => !receiptCodes.has(item.code)) &&
      !auth.requirePermission(req, res, "inventory.write")
    )
      return;
    if (
      delta?.items?.some(
        (item) =>
          receiptCodes.has(item.code) &&
          Object.keys(item.values || {}).some((k) =>
            ["manual", "monitor"].includes(k),
          ),
      ) &&
      !auth.requirePermission(req, res, "inventory.write")
    )
      return;
    if (
      !delta?.items?.length &&
      !delta?.receipts?.length &&
      !delta?.settings &&
      !auth.requirePermission(req, res, "inventory.write")
    )
      return;
  }
  const current = one.get();
  if (revision !== current.rev) return res.sendStatus(409);
  let state;
  try {
    state =
      restore || applyChanges(JSON.parse(current.body), delta, actorFor(req));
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
    auth.recordAuthor(
      req,
      revision + 1,
      updatedAt,
      restore ? "restore" : "state",
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  res.json({ revision: revision + 1, updatedAt });
});
app.post("/api/movements", express.json({ limit: "10kb" }), (req, res) => {
  if (!auth.requirePermission(req, res, "inventory.write")) return;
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
    .prepare(
      "SELECT fingerprint,result,user_id FROM movement_requests WHERE id=?",
    )
    .get(operation.id);
  if (previous)
    return previous.fingerprint === fingerprint &&
      previous.user_id === (req.user?.id ?? null)
      ? res.type("json").send(previous.result)
      : res
          .status(409)
          .json({ message: "Esse identificador pertence a outro lançamento." });
  const current = one.get();
  if (operation.revision !== current.rev)
    return res.status(409).json({
      message:
        "Outro aparelho atualizou o estoque. Confira os saldos e tente novamente.",
    });
  const at = new Date().toISOString();
  let state;
  try {
    state = applyMovement(JSON.parse(current.body), operation, at);
    state.audit.at(-1).actor = actorFor(req);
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
    db.prepare(
      "INSERT INTO movement_requests(id,fingerprint,result,user_id) VALUES (?,?,?,?)",
    ).run(operation.id, fingerprint, result, req.user?.id ?? null);
    auth.recordAuthor(req, current.rev + 1, at, "movement");
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  res.type("json").send(result);
});
app.use((err, req, res, next) => res.sendStatus(err.status || 500));
app.listen(
  Number(process.env.PORT || 3000),
  process.env.HSB_LOCAL_HTTP === "1" ? "127.0.0.1" : "0.0.0.0",
);
