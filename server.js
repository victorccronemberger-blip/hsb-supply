import express from "express";
import compression from "compression";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve, join, dirname, isAbsolute } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { officialSloCatalog, validBackup, validCalendarDate } from "./validate.js";
import { planReceipts, receiptIdentity, receiptKey, receiptResetAt, receiptResetDay, physicalCountDay, invoiceQuantity, invoiceReceived,
  reconcileConference, receiptPdfIdentity, conferenceDocumentIssue,
  validReceivingMode, validConferenceNotes, validReceiptInvoices, attentionSourceKey, validAttentionSources,
  hasReceiptShortfall, stocktakeClosingDifference } from "./public/receipt-rules.js";
import { readStockPdf } from "./stock-pdf.js";
import { readTransferNotePdf } from "./transfer-note-pdf.js";
import { applyMovement, saoPauloDay } from "./movement-rules.js";
import { installAuth, actorFor } from "./auth.js";
import { stocktakeReportRows, stocktakeReportXlsx, stocktakeReportPrint } from "./stocktake-report.js";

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
db.exec(`
CREATE TABLE IF NOT EXISTS pdf_catalog (code TEXT PRIMARY KEY, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS conference_drafts (
  owner TEXT NOT NULL, day TEXT NOT NULL, event TEXT NOT NULL, version INTEGER NOT NULL,
  updated_at TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (owner, day, event)
);
CREATE TABLE IF NOT EXISTS conference_workbooks (
  owner TEXT NOT NULL, digest TEXT NOT NULL, body BLOB NOT NULL,
  published INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (owner, digest)
);
CREATE TABLE IF NOT EXISTS conference_finishes (
  owner TEXT NOT NULL, key TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL,
  PRIMARY KEY(owner,key)
);
CREATE TABLE IF NOT EXISTS conference_handoffs (
  owner TEXT NOT NULL, key TEXT NOT NULL, recipient TEXT NOT NULL, day TEXT NOT NULL, event TEXT NOT NULL,
  fingerprint TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(owner,key)
);
CREATE TABLE IF NOT EXISTS conference_workbook_grants (
  owner TEXT NOT NULL, day TEXT NOT NULL, event TEXT NOT NULL, digest TEXT NOT NULL, source TEXT NOT NULL,
  PRIMARY KEY(owner,day,event,digest), FOREIGN KEY(owner,day,event) REFERENCES conference_drafts(owner,day,event)
    ON UPDATE CASCADE ON DELETE CASCADE,
  FOREIGN KEY(source,digest) REFERENCES conference_workbooks(owner,digest)
);
CREATE TABLE IF NOT EXISTS conference_global (
  id TEXT PRIMARY KEY, day TEXT NOT NULL, event TEXT NOT NULL, prepared_by TEXT NOT NULL,
  activated_at TEXT NOT NULL, actor TEXT NOT NULL, closed_at TEXT, revision INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS conference_global_active ON conference_global((1)) WHERE closed_at IS NULL;
CREATE TABLE IF NOT EXISTS conference_global_edits (
  session_id TEXT NOT NULL REFERENCES conference_global(id), key TEXT NOT NULL, actor_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL, code TEXT NOT NULL, note TEXT, confirmed REAL, at TEXT NOT NULL, actor TEXT NOT NULL,
  PRIMARY KEY(session_id,actor_id,key)
);
CREATE INDEX IF NOT EXISTS conference_global_edits_session ON conference_global_edits(session_id,at);
CREATE UNIQUE INDEX IF NOT EXISTS conference_drafts_assigned ON conference_drafts(day,event)
  WHERE json_type(body,'$.handoff')='object';
CREATE INDEX IF NOT EXISTS conference_workbooks_digest ON conference_workbooks(digest, published);`);
db.exec(`
CREATE TABLE IF NOT EXISTS stocktakes (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL, operator TEXT NOT NULL,
  version INTEGER NOT NULL, started TEXT NOT NULL, closed TEXT,
  revision INTEGER NOT NULL, reference TEXT NOT NULL, counted TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS stocktake_operations (
  owner TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL, target TEXT NOT NULL, PRIMARY KEY(owner,id)
);
CREATE TABLE IF NOT EXISTS stocktake_activity (
  seq INTEGER PRIMARY KEY, stocktake_id TEXT NOT NULL, who TEXT NOT NULL,
  action TEXT NOT NULL, code TEXT, qty REAL, total REAL, note TEXT NOT NULL, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS stocktake_removals (
  stocktake_id TEXT NOT NULL, code TEXT NOT NULL, version INTEGER NOT NULL,
  PRIMARY KEY (stocktake_id, code)
);
CREATE TABLE IF NOT EXISTS stocktake_reviews (
  stocktake_id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'pending',
  decided_at TEXT, decided_by TEXT, reason TEXT, revision INTEGER, request_hash TEXT
);
CREATE TABLE IF NOT EXISTS stocktake_photos (
  stocktake_id TEXT NOT NULL, id TEXT NOT NULL, status TEXT NOT NULL, code TEXT,
  qty REAL NOT NULL, note TEXT NOT NULL, who TEXT NOT NULL, counted_at TEXT NOT NULL, jpeg BLOB NOT NULL,
  reviewed_by TEXT, reviewed_at TEXT, request_hash TEXT,
  PRIMARY KEY (stocktake_id, id)
);
CREATE TABLE IF NOT EXISTS stocktake_photo_references (
  stocktake_id TEXT PRIMARY KEY, snapshot TEXT NOT NULL
);`);
db.exec("BEGIN IMMEDIATE");
try {
  if (!db.prepare("PRAGMA table_info(stocktakes)").all().some((column) => column.name === "shared")) {
    db.exec("ALTER TABLE stocktakes ADD COLUMN shared INTEGER NOT NULL DEFAULT 0");
    const original = db.prepare(`SELECT id, operator, counted FROM stocktakes WHERE closed IS NULL
      ORDER BY json_array_length(counted) DESC, started, id LIMIT 1`).get();
    if (original) {
      db.prepare("UPDATE stocktakes SET shared=1 WHERE id=?").run(original.id);
      const log = db.prepare(`INSERT INTO stocktake_activity (stocktake_id,who,action,code,qty,total,note,at)
        VALUES (?,?, 'legacy',?,?,?,?,?)`);
      for (const entry of JSON.parse(original.counted))
        log.run(original.id, original.operator, entry.code, entry.qty, entry.qty, entry.note || "", entry.countedAt);
    }
  }
  db.exec(`DROP INDEX IF EXISTS stocktakes_one_open;
    CREATE UNIQUE INDEX IF NOT EXISTS stocktakes_team_open ON stocktakes(shared) WHERE shared=1 AND closed IS NULL;
    CREATE INDEX IF NOT EXISTS stocktake_activity_by_session ON stocktake_activity(stocktake_id,seq);
    COMMIT`);
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
}
const pdfCatalog = () => db.prepare("SELECT body FROM pdf_catalog").all().map((row) => JSON.parse(row.body));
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
const hasRecoveryDependencies = db.prepare(`SELECT (
  EXISTS(SELECT 1 FROM movement_requests) OR EXISTS(SELECT 1 FROM conference_finishes) OR
  EXISTS(SELECT 1 FROM conference_drafts) OR EXISTS(SELECT 1 FROM stocktakes)
) AS present`);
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
function applyChanges(state, delta, actor, at) {
  if (!delta || !Array.isArray(delta.items) || !Array.isArray(delta.receipts))
    throw Error("Lançamento incompleto.");
  const byCode = new Map(state.items.map((item) => [item.code, item]));
  const resetDay = receiptResetDay(state.audit);
  if (resetDay && delta.receipts.some((row) => row?.day < resetDay))
    throw Error("Espelho anterior ao reinício do estoque.");
  const registered = new Set(state.receipts.map(receiptIdentity));
  const eventKey = (row) => row.day + "|" + (row.event || "principal");
  const conferences = new Set(state.receipts.filter((row) => row.conference).map(eventKey));
  if (delta.receipts.some((row) => row?.conference === true &&
      (registered.has(receiptIdentity(row)) || conferences.has(eventKey(row)))))
    throw Error("A conferência desta manobra já foi registrada.");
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
  const attention = new Map((state.attention ?? []).filter((item) => !item.done).map((item) => [item.code, item]));
  for (const row of plan.receipts) {
    const item = attention.get(row.code);
    if (item) state.audit.push({ at, actor, code: row.code, action: "Item de Atenção na manobra",
      detail: JSON.stringify({ day: row.day, manobra: row.event || "principal", arquivo: row.file, orientacao: item.note }) });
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
    authVersion: 5,
    stockCatalogVersion: 2,
    conferenceWriteVersion: 2,
    stockPdfVersion: 3,
    operationVersion: 6,
    attentionVersion: 2,
    stockExceptionsVersion: 1,
    recoveryVersion: 1,
    receivingHandoffVersion: 1,
    hospitalDocumentsVersion: 2,
    globalConferenceVersion: 1,
    conferenceReportVersion: 1,
    conferenceWorkbookVersion: 1,
    stocktakeVersion: 5,
    stocktakePhotoSearchVersion: 1,
    stocktakeReportVersion: 1,
    connectedWorkflowVersion: 2,
    receivingCommitVersion: 1,
    receivingDocumentsVersion: 1,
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
const adminConferenceTools = new Map([
  ["GET", new Set(["state", "revision", "attention", "conference-drafts", "conference-global", "conference-report"])],
  ["POST", new Set(["conference-drafts", "conference-workbooks", "transfer-note-pdf", "conference-finish", "conference-global/lines"])],
]);
app.use((req, res, next) => {
  if (!req.path.startsWith("/api/admin/prep/")) return next();
  if (!requireStocktakeAdmin(req, res)) return;
  const tail = req.path.slice("/api/admin/prep/".length);
  if (!adminConferenceTools.get(req.method)?.has(tail) && !(req.method === "GET" && /^conference-workbooks\/[a-f0-9]{64}$/.test(tail)))
    return res.sendStatus(404);
  req.url = "/api/" + req.url.slice("/api/admin/prep/".length);
  next();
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
app.get("/api/attention", (req, res) => {
  if (!auth.requirePermission(req, res, "inventory.read")) return;
  const { list } = db.prepare("SELECT json_extract(body, '$.attention') AS list FROM inventory WHERE id=1").get();
  res.json({ items: list ? JSON.parse(list) : [] });
});
app.get("/api/attention/team", (req, res) => {
  if (auth.requirePermission(req, res, "inventory.read") && auth.requirePermission(req, res, "inventory.write"))
    res.json({ users: auth.attentionTeam() });
});
function verifyAttentionEvidence(req, state, code, source) {
  if (source.kind === "receipt") {
    const row = state.receipts.findLast((entry) => entry.code === code && entry.day === source.day &&
      (entry.event || "principal") === source.event);
    if (row?.conference === true && row.loaded === source.loaded && hasReceiptShortfall(row))
      return { kind: "receipt", day: source.day, event: source.event, loaded: source.loaded };
  } else {
    const row = stocktakeById.get(draftOwner(req), source.id);
    if (row && stocktakeReview.get(row.id)?.status === "approved") {
      const entry = JSON.parse(row.counted).find((item) => item.code === code);
      if (stocktakeClosingDifference(entry)) return { kind: "stocktake", id: source.id };
    }
  }
  return null;
}
app.post("/api/attention", express.json({ limit: "8kb" }), (req, res) => {
  if (!auth.requirePermission(req, res, "inventory.write")) return;
  const { code, note, done, revision, expectedVersion, assigneeId, due, evidence = [] } = req.body ?? {};
  if (typeof code !== "string" || !/^\d+$/.test(code) || typeof done !== "boolean" ||
      (note !== undefined && (typeof note !== "string" || note.length > 240)) ||
      (assigneeId != null && (typeof assigneeId !== "string" || assigneeId.length > 36)) ||
      (due != null && !validCalendarDate(due)) || !validAttentionSources(evidence) || evidence.length > 5 ||
      (expectedVersion !== undefined && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0)))
    return res.status(422).json({ message: "Confira o material, a orientação, o responsável e o prazo." });
  db.exec("BEGIN IMMEDIATE");
  try {
    if (!auth.allowed(req, "inventory.write") || ((evidence.length || assigneeId) && !auth.allowed(req, "inventory.read")))
      throw Object.assign(Error("Seu acesso não permite editar Atenção."), { status: 403 });
    const current = one.get();
    const state = JSON.parse(current.body);
    const fail = (status, message) => { throw Object.assign(Error(message), { status }); };
    if (!state.items.some((item) => item.code === code)) fail(422, "Escolha um material com código oficial no cadastro.");
    state.attention ??= [];
    const previous = state.attention.find((item) => item.code === code);
    if (!previous && (done || note === undefined)) fail(422, "Este material ainda não está na lista de Atenção.");
    if (expectedVersion === undefined && revision !== current.rev)
      fail(409, "O estoque mudou em outro aparelho. Recarregue a lista antes de salvar.");
    const assignee = assigneeId === undefined || assigneeId === previous?.assignee?.id ? previous?.assignee ?? null :
      assigneeId === null ? null : auth.attentionAssignee(assigneeId);
    if (assigneeId && !assignee) fail(422, "Escolha uma pessoa ativa com acesso ao estoque.");
    const sources = new Map((previous?.sources ?? []).map((source) => [attentionSourceKey(source), source]));
    for (const hint of evidence) {
      const key = attentionSourceKey(hint);
      if (sources.has(key)) continue;
      const verified = verifyAttentionEvidence(req, state, code, hint);
      if (!verified) fail(409, "A origem da pendência ficou indisponível. Revise o recebimento ou o inventário antes de vincular.");
      sources.set(key, verified);
    }
    if (sources.size > 40) fail(422, "O material já tem 40 referências de acompanhamento.");
    const instructions = note?.trim() ?? previous.note;
    const dueDate = due === undefined ? previous?.due ?? null : due;
    const sameOrientation = previous?.note === instructions && previous.done === done;
    if (sameOrientation && (previous.assignee?.id ?? null) === (assignee?.id ?? null) &&
        (previous.due ?? null) === dueDate && (previous.sources?.length ?? 0) === sources.size) {
      db.exec("COMMIT");
      return res.json({ revision: current.rev, updatedAt: current.updatedAt, item: previous });
    }
    if (expectedVersion !== undefined && expectedVersion !== (previous ? previous.version ?? 1 : 0))
      fail(409, "Esta pendência mudou em outro aparelho. Revise a versão atual antes de salvar.");
    const at = new Date(Math.max(Date.now(), (Date.parse(previous?.updatedAt ?? previous?.at) || 0) + 1)).toISOString();
    const item = { code, note: instructions, done, at: sameOrientation ? previous.at : at, updatedAt: at,
      version: previous ? (previous.version ?? 1) + 1 : 1, due: dueDate, assignee, sources: [...sources.values()] };
    const action = done && !previous?.done ? "Atenção concluída" : !previous ? "Atenção adicionada" : "Atenção atualizada";
    if (previous) Object.assign(previous, item);
    else state.attention.push(item);
    state.audit.push({ at, code, action, detail: JSON.stringify({ orientacao: item.note, prazo: item.due,
      responsavel: item.assignee?.name ?? null, origens: item.sources, concluido: done }), actor: actorFor(req) });
    if (!update.run(JSON.stringify(state), at, current.rev).changes) fail(409, "O estoque mudou. Tente salvar novamente.");
    auth.recordAuthor(req, current.rev + 1, at, "attention");
    db.exec("COMMIT");
    res.json({ revision: current.rev + 1, updatedAt: at, item });
  } catch (error) {
    db.exec("ROLLBACK");
    if (!error.status) throw error;
    res.status(error.status).json({ message: error.message });
  }
});
const draftGuard = (req, res, next) => {
  if (auth.requirePermission(req, res, "receipts.import") &&
      auth.requirePermission(req, res, "inventory.read")) next();
};
const draftOwner = (req) => String(req.user?.id ?? "bootstrap");
const stocktakeById = db.prepare("SELECT * FROM stocktakes WHERE (shared=1 OR owner=?) AND id=?");
const sharedStocktake = db.prepare("SELECT * FROM stocktakes WHERE shared=1 AND closed IS NULL");
const recordStocktakeOperation = db.prepare("INSERT INTO stocktake_operations (owner,id,fingerprint,target) VALUES (?,?,?,?)");
const logStocktake = db.prepare(`INSERT INTO stocktake_activity (stocktake_id,who,action,code,qty,total,note,at)
  VALUES (?,?,?,?,?,?,?,?)`);
const stocktakeRemoval = db.prepare("SELECT version FROM stocktake_removals WHERE stocktake_id=? AND code=?");
const setStocktakeRemoval = db.prepare(`INSERT INTO stocktake_removals (stocktake_id,code,version) VALUES (?,?,?)
  ON CONFLICT(stocktake_id,code) DO UPDATE SET version=excluded.version`);
const stocktakeReview = db.prepare(`SELECT status, decided_at AS decidedAt, decided_by AS decidedBy, reason, revision
  FROM stocktake_reviews WHERE stocktake_id=?`);
const adminStocktake = db.prepare("SELECT s.* FROM stocktakes s JOIN stocktake_reviews r ON r.stocktake_id=s.id WHERE s.id=?");
const photoRows = db.prepare(`SELECT id,status,code,qty,note,who,counted_at AS countedAt,reviewed_by AS reviewedBy,reviewed_at AS reviewedAt
  FROM stocktake_photos WHERE stocktake_id=? ORDER BY counted_at,id`);
const insertPhoto = db.prepare(`INSERT INTO stocktake_photos (stocktake_id,id,status,code,qty,note,who,counted_at,jpeg)
  VALUES (?,?,?,?,?,?,?,?,?)`);
const hasPendingPhoto = db.prepare("SELECT 1 FROM stocktake_photos WHERE stocktake_id=? AND status='pending' LIMIT 1");
const stocktakePhotoId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const physicalSnapshot = (item) => item ? [item.f ?? null, item.fd ?? null, item.ft ?? null, item.fsource ?? null, item.fCountDay ?? null] : null;
function publicStocktake(row) {
  if (!row) return null;
  const { id, version, started, closed, revision, operator, counted, shared } = row;
  return { id, version, started, closed, revision, operator, shared: !!shared, entries: JSON.parse(counted),
    photos: photoRows.all(id),
    review: closed ? stocktakeReview.get(id) ?? null : null };
}
app.get("/api/stocktakes", (req, res) => {
  if (!auth.requirePermission(req, res, "inventory.read")) return;
  const owner = draftOwner(req);
  const { id, known, summary } = req.query;
  if (summary === "1") {
    const active = db.prepare(`SELECT s.id,s.started,json_array_length(s.counted) AS count,
      (SELECT count(*) FROM stocktake_photos p WHERE p.stocktake_id=s.id AND p.status='pending') AS pendingPhotos
      FROM stocktakes s WHERE s.shared=1 AND s.closed IS NULL`).get() ?? null;
    const { pending } = db.prepare(`SELECT count(*) AS pending FROM stocktake_reviews r
      JOIN stocktakes s ON s.id=r.stocktake_id WHERE r.status='pending' AND (s.shared=1 OR s.owner=?)`).get(owner);
    const latest = db.prepare(`SELECT s.id,s.closed,r.status FROM stocktakes s
      LEFT JOIN stocktake_reviews r ON r.stocktake_id=s.id
      WHERE s.closed IS NOT NULL AND (s.shared=1 OR s.owner=?)
      ORDER BY (r.status IS 'pending') DESC,s.closed DESC,s.id DESC LIMIT 1`).get(owner) ?? null;
    return res.json({ active, pending, latest });
  }
  if (id !== undefined && typeof id !== "string") return res.sendStatus(422);
  const row = id ? stocktakeById.get(owner, id) : sharedStocktake.get();
  if (id && !row) return res.status(404).json({ message: "Inventário indisponível." });
  const version = row ? row.id + ":" + row.version : "empty";
  if (known === version) return res.json({ unchanged: true });
  const history = db.prepare(`SELECT s.id, s.started, s.closed, s.shared, json_array_length(s.counted) AS count, r.status
    FROM stocktakes s LEFT JOIN stocktake_reviews r ON r.stocktake_id=s.id
    WHERE (s.shared=1 OR s.owner=?) AND s.closed IS NOT NULL ORDER BY s.closed DESC LIMIT 30`).all(owner);
  const privateDrafts = db.prepare(`SELECT id, started, json_array_length(counted) AS count FROM stocktakes
    WHERE owner=? AND shared=0 AND closed IS NULL ORDER BY started DESC`).all(owner);
  res.json({ session: publicStocktake(row), history, privateDrafts, version });
});
app.get("/api/stocktakes/:id/activity", (req, res) => {
  if (!auth.requirePermission(req, res, "inventory.read")) return;
  const row = stocktakeById.get(draftOwner(req), req.params.id);
  if (!row) return res.sendStatus(404);
  const order = row.closed ? "ORDER BY seq" : "ORDER BY seq DESC LIMIT 40";
  const activity = db.prepare(`SELECT who,action,code,qty,total,note,at FROM stocktake_activity WHERE stocktake_id=? ${order}`).all(row.id);
  res.json({ activity });
});
const decimalQuantity = (value) => Number(value.toFixed(6));
function stocktakeJpeg(value) {
  if (typeof value !== "string" || value.length > 560000 || value.length % 4 || !/^[A-Za-z\d+/]+={0,2}$/.test(value)) return null;
  const jpeg = Buffer.from(value, "base64");
  return jpeg.length > 128 && jpeg[0] === 255 && jpeg[1] === 216 && jpeg[2] === 255 &&
    jpeg.at(-2) === 255 && jpeg.at(-1) === 217 ? jpeg : null;
}
app.post("/api/stocktakes", express.json({ limit: "565kb" }), (req, res) => {
  if (!auth.requirePermission(req, res, "inventory.read") || !auth.requirePermission(req, res, "inventory.write")) return;
  const owner = draftOwner(req);
  const { action, id, version, lineVersion, key, code, qty, note, photo, photoId } = req.body ?? {};
  const who = actorFor(req)?.nome ?? "Conta inicial";
  const conflict = "A contagem mudou em outro aparelho. Atualize antes de registrar.";
  if (!["start", "add", "correct", "remove", "finish", "photo-pending", "remove-photo"].includes(action) ||
      (action !== "start" && (typeof id !== "string" || !Number.isInteger(version) || version < 1)) ||
      (action === "remove" && (lineVersion === undefined || typeof code !== "string" || !/^\d+$/.test(code))) ||
      (action === "remove-photo" && (typeof photoId !== "string" || !stocktakePhotoId.test(photoId))) ||
      (lineVersion !== undefined && (!Number.isInteger(lineVersion) || lineVersion < 1)) ||
      typeof key !== "string" || !/^[a-f0-9-]{36}$/i.test(key))
    return res.status(422).json({ message: "Identificação da contagem inválida." });
  const counting = ["add", "correct", "photo-pending"].includes(action);
  if (counting && ((action !== "photo-pending" && (typeof code !== "string" || !/^\d+$/.test(code))) ||
      !Number.isFinite(qty) || qty < 0 || qty > Number.MAX_SAFE_INTEGER || decimalQuantity(qty) !== qty ||
      typeof note !== "string" || note.length > 240))
    return res.status(422).json({ message: "Informe um código e uma quantidade válida, com até seis casas decimais." });
  const jpeg = photo === undefined ? null : stocktakeJpeg(photo);
  if ((photo !== undefined && (!counting || !jpeg || !stocktakePhotoId.test(key))) || (action === "photo-pending" && !jpeg))
    return res.status(422).json({ message: "Selecione uma foto válida. A identificação posterior precisa de uma imagem." });
  const fingerprint = createHash("sha256").update(JSON.stringify(req.body)).digest("hex");
  db.exec("BEGIN IMMEDIATE");
  try {
    const previous = db.prepare("SELECT fingerprint,target FROM stocktake_operations WHERE owner=? AND id=?").get(owner, key);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw Object.assign(Error(conflict), { status: 409 });
      const registered = stocktakeById.get(owner, previous.target);
      db.exec("COMMIT");
      return res.json(publicStocktake(registered));
    }
    if (action === "start") {
      let row = sharedStocktake.get();
      if (!row) {
        const snapshot = one.get();
        const at = new Date().toISOString();
        const reference = Object.fromEntries(JSON.parse(snapshot.body).items.map((item) =>
          [item.code, [item.s, item.sd, item.f]]));
        db.prepare(`INSERT INTO stocktakes (id,owner,operator,version,started,revision,reference,counted,shared)
          VALUES (?,?,?,1,?,?,?,'[]',1)`).run(key, owner, who, at, snapshot.rev, JSON.stringify(reference));
        logStocktake.run(key, who, "start", null, null, null, "", at);
        row = stocktakeById.get(owner, key);
      }
      recordStocktakeOperation.run(owner, key, fingerprint, row.id);
      db.exec("COMMIT");
      return res.json(publicStocktake(row));
    }
    const row = stocktakeById.get(owner, id);
    if (!row) throw Object.assign(Error("Inventário indisponível."), { status: 404 });
    if (row.closed || version > row.version ||
        (action === "finish" && version !== row.version))
      throw Object.assign(Error(conflict), { status: 409 });
    const entries = JSON.parse(row.counted);
    const at = new Date().toISOString();
    const nextVersion = row.version + 1;
    const entryIndex = entries.findIndex((entry) => entry.code === code);
    const existing = entries[entryIndex];
    if (action === "finish") {
      const pendingPhoto = hasPendingPhoto.get(id);
      if (!entries.length && !pendingPhoto) throw Object.assign(Error("Adicione pelo menos um item à contagem."), { status: 422 });
      const catalog = new Map(JSON.parse(one.get().body).items.map((item) => [item.code, item]));
      for (const entry of entries) {
        const item = catalog.get(entry.code);
        entry.systemAtClose = item?.s ?? null;
        entry.systemDayAtClose = item?.sd ?? null;
        entry.physicalAtClose = physicalSnapshot(item);
        entry.physicalChangedBeforeClose = entry.physicalAtCount !== undefined &&
          JSON.stringify(entry.physicalAtCount) !== JSON.stringify(entry.physicalAtClose);
      }
      if (pendingPhoto) {
        const snapshot = Object.fromEntries([...catalog].map(([code, item]) => [code, [item.s, item.sd, physicalSnapshot(item)]]));
        db.prepare("INSERT INTO stocktake_photo_references VALUES (?,?)").run(id, JSON.stringify(snapshot));
      }
      db.prepare("INSERT INTO stocktake_reviews (stocktake_id) VALUES (?)").run(id);
      logStocktake.run(id, who, "finish", null, null, null, "", at);
    } else if (action === "photo-pending") {
      insertPhoto.run(id, randomUUID(), "pending", null, qty, note.trim(), who, at, jpeg);
      logStocktake.run(id, who, action, null, qty, null, note.trim(), at);
    } else if (action === "remove-photo") {
      const removed = db.prepare(`UPDATE stocktake_photos SET status='discarded',reviewed_by=?,reviewed_at=?
        WHERE stocktake_id=? AND id=? AND status='pending' RETURNING qty,note`).get(who, at, id, photoId);
      if (!removed) throw Object.assign(Error(conflict), { status: 409 });
      logStocktake.run(id, who, action, null, removed.qty, null, removed.note, at);
    } else if (action === "remove") {
      if (!existing || lineVersion > version || lineVersion !== (existing.version ?? row.version))
        throw Object.assign(Error(conflict), { status: 409 });
      entries.splice(entryIndex, 1);
      setStocktakeRemoval.run(id, code, nextVersion);
      db.prepare("UPDATE stocktake_photos SET status='discarded',reviewed_by=?,reviewed_at=? WHERE stocktake_id=? AND code=? AND status='linked'")
        .run(who, at, id, code);
      logStocktake.run(id, who, "remove", code, existing.qty, null, existing.note ?? "", at);
    } else {
      const item = JSON.parse(one.get().body).items.find((item) => item.code === code);
      if (!item) throw Object.assign(Error("Escolha um código do cadastro oficial."), { status: 422 });
      if ((action === "correct" && (!existing || (lineVersion ?? version) !== (existing.version ?? row.version))) ||
          (action === "add" && version < Math.max(existing?.correctionVersion ?? 1, stocktakeRemoval.get(id, code)?.version ?? 1)))
        throw Object.assign(Error("O total deste material foi alterado. Confira a nova contagem antes de registrar."), { status: 409 });
      const [system, systemDay, physical] = JSON.parse(row.reference)[code] ?? [null, null, null];
      const total = action === "add" ? decimalQuantity((existing?.qty ?? 0) + qty) : qty;
      if (total > Number.MAX_SAFE_INTEGER)
        throw Object.assign(Error("A quantidade total excede o limite do inventário."), { status: 422 });
      const entry = { code, name: item.name, segment: item.segment, qty: total, system, systemDay, physical,
        note: note.trim() || (action === "add" ? existing?.note ?? "" : ""), countedAt: at, countedBy: who,
        firstCountedAt: action === "add" && existing ? existing.firstCountedAt ?? existing.countedAt : at,
        physicalAtCount: action === "add" && existing ? existing.physicalAtCount : physicalSnapshot(item),
        version: nextVersion, correctionVersion: action === "correct" ? nextVersion : existing?.correctionVersion ?? 1 };
      if (existing) Object.assign(existing, entry);
      else entries.push(entry);
      if (jpeg) insertPhoto.run(id, randomUUID(), "linked", code, qty, note.trim(), who, at, jpeg);
      logStocktake.run(id, who, action, code, qty, total, note.trim(), at);
    }
    const closed = action === "finish" ? at : null;
    const counted = JSON.stringify(entries);
    db.prepare("UPDATE stocktakes SET version=?, closed=?, counted=? WHERE id=?")
      .run(nextVersion, closed, counted, id);
    recordStocktakeOperation.run(owner, key, fingerprint, row.id);
    db.exec("COMMIT");
    return res.json(publicStocktake({ ...row, version: nextVersion, closed, counted }));
  } catch (error) {
    db.exec("ROLLBACK");
    if (!error.status) throw error;
    res.status(error.status).json({ message: error.message });
  }
});
function requireStocktakeAdmin(req, res) {
  try {
    auth.assertAdmin(req);
    return true;
  } catch (error) {
    if (error.status !== 403) throw error;
    res.status(403).json({ message: error.message });
    return false;
  }
}
function stocktakeReviewDetails(row, state) {
  const session = publicStocktake(row);
  const catalog = new Map(state.items.map((item) => [item.code, item]));
  const day = saoPauloDay(new Date(row.closed));
  session.entries = session.entries.map((entry) => {
    const item = catalog.get(entry.code);
    const live = physicalSnapshot(item);
    const firstCount = entry.firstCountedAt ?? entry.countedAt ?? row.started;
    const blocked = !item || !entry.physicalAtClose || entry.physicalChangedBeforeClose ||
      JSON.stringify(live) !== JSON.stringify(entry.physicalAtClose) ||
      (live[2] != null && live[2] > firstCount) || (live[1] != null && live[1] > day);
    return { ...entry, currentPhysical: item?.f ?? null, blocked };
  });
  return session;
}
app.get("/api/admin/stocktakes", (req, res) => {
  if (!requireStocktakeAdmin(req, res)) return;
  const { status = "pending", offset = "0" } = req.query;
  if (!["pending", "approved", "rejected"].includes(status) || typeof offset !== "string" || !/^\d{1,8}$/.test(offset))
    return res.sendStatus(422);
  const sessions = db.prepare(`SELECT s.id, s.started, s.closed, s.operator, json_array_length(s.counted) AS count,
    r.status, r.decided_at AS decidedAt, r.decided_by AS decidedBy,
    (SELECT count(*) FROM stocktake_photos p WHERE p.stocktake_id=s.id AND p.status='pending') AS pendingPhotos
    FROM stocktake_reviews r JOIN stocktakes s ON s.id=r.stocktake_id
    WHERE r.status=? ORDER BY s.closed DESC, s.id DESC LIMIT 25 OFFSET ?`).all(status, Number(offset));
  const { total } = db.prepare("SELECT count(*) AS total FROM stocktake_reviews WHERE status=?").get(status);
  res.json({ sessions, total });
});
app.get("/api/admin/stocktakes/:id", (req, res) => {
  if (!requireStocktakeAdmin(req, res)) return;
  const row = adminStocktake.get(req.params.id);
  if (!row) return res.status(404).json({ message: "Inventário indisponível para avaliação." });
  res.json(stocktakeReviewDetails(row, JSON.parse(one.get().body)));
});
app.get("/api/admin/stocktakes/:id/report", async (req, res) => {
  if (!requireStocktakeAdmin(req, res)) return;
  const { format } = req.query;
  if (!["xlsx", "print"].includes(format)) return res.sendStatus(422);
  const inventory = adminStocktake.get(req.params.id);
  if (!inventory) return res.sendStatus(404);
  const rows = stocktakeReportRows(JSON.parse(inventory.counted), JSON.parse(one.get().body).items);
  if (!rows.length) return res.status(422).json({ message: "Identifique pelo menos um item para gerar a planilha." });
  if (format === "print") {
    const { total: pendingPhotos } = db.prepare("SELECT count(*) AS total FROM stocktake_photos WHERE stocktake_id=? AND status='pending'").get(inventory.id);
    return res.type("html").send(stocktakeReportPrint(rows, { closed: inventory.closed, pendingPhotos, generatedAt: new Date() }));
  }
  const file = stocktakeReportXlsx(rows);
  const name = `Cyara_Inventario_${saoPauloDay(new Date(inventory.closed))}_${inventory.id.slice(0, 8)}.xlsx`;
  res.attachment(name).type(file.type).send(Buffer.from(await file.arrayBuffer()));
});
app.get("/api/admin/stocktakes/:id/catalog", (req, res) => {
  if (!requireStocktakeAdmin(req, res)) return;
  const row = adminStocktake.get(req.params.id);
  if (!row) return res.sendStatus(404);
  const normalize = (text) => String(text ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
  const { offset = "0" } = req.query;
  if (typeof req.query.q !== "string" || req.query.q.length > 120 || typeof offset !== "string" || !/^\d{1,8}$/.test(offset))
    return res.sendStatus(422);
  const query = normalize(req.query.q);
  if (!query) return res.json({ items: [], total: 0 });
  const snapshot = JSON.parse(db.prepare("SELECT snapshot FROM stocktake_photo_references WHERE stocktake_id=?").get(row.id)?.snapshot ?? "{}");
  const counted = new Map(JSON.parse(row.counted).map((entry) => [entry.code, entry.qty]));
  const found = JSON.parse(one.get().body).items.filter((item) => Object.hasOwn(snapshot, item.code) &&
    (item.code.startsWith(query) || normalize(item.name).includes(query) || normalize(item.p12).includes(query)))
    .sort((a, b) => Number(b.code === query) - Number(a.code === query));
  const start = Number(offset);
  const items = found.slice(start, start + 18)
    .map(({ code, name, p12, segment }) => ({ code, name, p12, segment, counted: counted.get(code) ?? null }));
  res.json({ items, total: found.length });
});
app.get("/api/admin/stocktakes/:id/photos/:photoId", (req, res) => {
  if (!requireStocktakeAdmin(req, res)) return;
  const photo = db.prepare("SELECT jpeg FROM stocktake_photos WHERE stocktake_id=? AND id=?").get(req.params.id, req.params.photoId);
  if (!photo) return res.sendStatus(404);
  res.set("Cross-Origin-Resource-Policy", "same-site").type("image/jpeg").send(Buffer.from(photo.jpeg));
});
app.post("/api/admin/stocktakes/:id/photos/:photoId", express.json({ limit: "4kb" }), (req, res) => {
  if (!requireStocktakeAdmin(req, res)) return;
  const { id, photoId } = req.params;
  const { decision, code, version, key } = req.body ?? {};
  const link = decision === "link";
  if (!stocktakePhotoId.test(photoId) || typeof key !== "string" || !stocktakePhotoId.test(key) ||
      !Number.isInteger(version) || version < 1 || (!link && decision !== "discard") ||
      (link && (typeof code !== "string" || !/^\d+$/.test(code))))
    return res.status(422).json({ message: "Confira o código escolhido para a foto." });
  const requestHash = createHash("sha256").update(JSON.stringify([req.user.id, key, decision, code, version])).digest("hex");
  db.exec("BEGIN IMMEDIATE");
  try {
    auth.assertAdmin(req);
    const row = adminStocktake.get(id);
    const photo = db.prepare(`SELECT status,qty,note,who,counted_at AS countedAt,request_hash AS requestHash
      FROM stocktake_photos WHERE stocktake_id=? AND id=?`).get(id, photoId);
    if (!row || !photo) throw Object.assign(Error("Foto indisponível neste inventário."), { status: 404 });
    const state = JSON.parse(one.get().body);
    if (photo.requestHash === requestHash) {
      db.exec("COMMIT");
      return res.json(stocktakeReviewDetails(row, state));
    }
    if (stocktakeReview.get(id)?.status !== "pending" || row.version !== version || photo.status !== "pending")
      throw Object.assign(Error("A foto ou o inventário já foi atualizado. Confira a revisão antes de continuar."), { status: 409 });
    const entries = JSON.parse(row.counted);
    const who = actorFor(req).nome;
    const at = new Date().toISOString();
    const nextVersion = row.version + 1;
    let total = null;
    if (link) {
      const item = state.items.find((row) => row.code === code);
      const snapshot = JSON.parse(db.prepare("SELECT snapshot FROM stocktake_photo_references WHERE stocktake_id=?").get(id)?.snapshot ?? "{}");
      if (!item || !Object.hasOwn(snapshot, code))
        throw Object.assign(Error("Escolha um código do catálogo usado no fechamento."), { status: 422 });
      const existing = entries.find((entry) => entry.code === code);
      const [system, systemDay, physical] = JSON.parse(row.reference)[code] ?? [null, null, null];
      const [systemAtClose, systemDayAtClose, physicalAtClose] = snapshot[code];
      total = decimalQuantity((existing?.qty ?? 0) + photo.qty);
      if (!Number.isFinite(total) || total > Number.MAX_SAFE_INTEGER)
        throw Object.assign(Error("A quantidade total excede o limite do inventário."), { status: 422 });
      const entry = { ...existing, code, name: item.name, segment: item.segment, qty: total, system, systemDay, physical,
        systemAtClose, systemDayAtClose, physicalAtClose, note: existing?.note || photo.note,
        countedAt: existing?.countedAt && existing.countedAt > photo.countedAt ? existing.countedAt : photo.countedAt,
        countedBy: existing?.countedAt && existing.countedAt > photo.countedAt ? existing.countedBy : photo.who,
        firstCountedAt: [existing?.firstCountedAt ?? existing?.countedAt, photo.countedAt].filter(Boolean).sort()[0],
        version: nextVersion };
      if (existing) Object.assign(existing, entry);
      else entries.push(entry);
    }
    db.prepare(`UPDATE stocktake_photos SET status=?,code=?,reviewed_by=?,reviewed_at=?,request_hash=?
      WHERE stocktake_id=? AND id=?`).run(link ? "linked" : "discarded", link ? code : null, who, at, requestHash, id, photoId);
    logStocktake.run(id, who, link ? "photo-linked" : "photo-discarded", link ? code : null, photo.qty, total, photo.note, at);
    const counted = JSON.stringify(entries);
    db.prepare("UPDATE stocktakes SET version=?,counted=? WHERE id=?").run(nextVersion, counted, id);
    db.exec("COMMIT");
    res.json(stocktakeReviewDetails({ ...row, version: nextVersion, counted }, state));
  } catch (error) {
    db.exec("ROLLBACK");
    if (!error.status) throw error;
    res.status(error.status).json({ message: error.message });
  }
});
app.post("/api/admin/stocktakes/:id", express.json({ limit: "4kb" }), (req, res) => {
  if (!requireStocktakeAdmin(req, res)) return;
  const { decision, version, key, reason = "" } = req.body ?? {};
  if (!["approved", "rejected"].includes(decision) || !Number.isInteger(version) || version < 1 ||
      typeof key !== "string" || !/^[a-f0-9-]{36}$/i.test(key) || typeof reason !== "string" || reason.length > 500)
    return res.status(422).json({ message: "Confira a decisão e use uma observação de até 500 caracteres." });
  const requestHash = createHash("sha256").update(JSON.stringify([req.user.id, key, decision, version, reason.trim()])).digest("hex");
  db.exec("BEGIN IMMEDIATE");
  try {
    auth.assertAdmin(req);
    const id = req.params.id;
    const row = adminStocktake.get(id);
    if (!row) throw Object.assign(Error("Inventário indisponível para avaliação."), { status: 404 });
    const review = db.prepare("SELECT status,request_hash FROM stocktake_reviews WHERE stocktake_id=?").get(id);
    if (review.request_hash === requestHash) {
      db.exec("COMMIT");
      return res.json(publicStocktake(row));
    }
    if (review.status !== "pending" || row.version !== version)
      throw Object.assign(Error("Este inventário já foi avaliado. Atualize os dados para ver a decisão."), { status: 409 });
    const at = new Date().toISOString();
    const actor = actorFor(req);
    let revision = null;
    if (decision === "approved") {
      if (hasPendingPhoto.get(id)) throw Object.assign(Error("Identifique ou descarte as fotos com código pendente antes de aprovar."), { status: 409 });
      const current = one.get();
      const state = JSON.parse(current.body);
      const { entries } = stocktakeReviewDetails(row, state);
      if (!entries.length) throw Object.assign(Error("O inventário precisa ter pelo menos um item identificado para aprovação."), { status: 422 });
      const blocked = entries.filter((entry) => entry.blocked);
      if (blocked.length) throw Object.assign(Error(`Saldo físico mudou para ${blocked.length} item(ns) após o início da contagem do código. Revise os itens indicados antes de decidir.`), { status: 409 });
      const day = saoPauloDay(new Date(row.closed));
      for (const entry of entries) {
        applyMovement(state, { id, code: entry.code, amount: entry.qty, day, mode: "physical-count" }, at);
        Object.assign(state.audit.at(-1), { action: "Inventário aprovado", actor });
      }
      if (!validBackup(state, pdfCatalog())) throw Object.assign(Error("A atualização do físico é incompatível com o cadastro."), { status: 422 });
      if (!update.run(JSON.stringify(state), at, current.rev).changes)
        throw Object.assign(Error("O estoque mudou. Atualize e confira a contagem."), { status: 409 });
      revision = current.rev + 1;
      auth.recordAuthor(req, revision, at, "stocktake-approval");
    }
    db.prepare(`UPDATE stocktake_reviews SET status=?, decided_at=?, decided_by=?, reason=?, revision=?, request_hash=?
      WHERE stocktake_id=?`).run(decision, at, actor.nome, reason.trim(), revision, requestHash, id);
    db.prepare("UPDATE stocktakes SET version=version+1 WHERE id=?").run(id);
    db.prepare("DELETE FROM stocktake_photo_references WHERE stocktake_id=?").run(id);
    logStocktake.run(id, actor.nome, decision, null, null, null, reason.trim(), at);
    db.exec("COMMIT");
    res.json(publicStocktake({ ...row, version: row.version + 1 }));
  } catch (error) {
    db.exec("ROLLBACK");
    if (!error.status) throw error;
    res.status(error.status).json({ message: error.message });
  }
});
const workbookDigest = /^[a-f0-9]{64}$/;
const globalOwner = "cyara-global";
const assignedDraft = db.prepare(`SELECT owner FROM conference_drafts
  WHERE day=? AND event=? AND (json_type(body,'$.handoff')='object' OR owner='cyara-global')`);
const activeGlobal = db.prepare("SELECT * FROM conference_global WHERE closed_at IS NULL");
const workbookOwner = db.prepare("SELECT owner FROM conference_workbooks WHERE owner=? AND digest=?");
const workbookGrant = db.prepare("SELECT source AS owner FROM conference_workbook_grants WHERE owner=? AND day=? AND event=? AND digest=?");
app.post("/api/conference-workbooks", draftGuard,
  express.raw({ type: "application/octet-stream", limit: 40e6 }), (req, res) => {
    if (!Buffer.isBuffer(req.body) || req.body.length < 22 || req.body.readUInt32LE(0) !== 0x04034b50)
      return res.status(422).json({ message: "Selecione o espelho em formato Excel .xlsx ou .xlsm." });
    const digest = createHash("sha256").update(req.body).digest("hex");
    db.prepare("INSERT OR IGNORE INTO conference_workbooks (owner,digest,body) VALUES (?,?,?)")
      .run(draftOwner(req), digest, req.body);
    res.json({ digest });
  });
app.get("/api/conference-workbooks/:digest", draftGuard, (req, res) => {
  const { digest } = req.params;
  if (!workbookDigest.test(digest)) return res.sendStatus(404);
  const owner = draftOwner(req);
  const workbook = db.prepare(`SELECT w.body FROM conference_workbooks w
    WHERE w.digest=? AND (w.owner=? OR w.published=1 OR EXISTS(
      SELECT 1 FROM conference_workbook_grants g WHERE g.owner=? AND g.digest=w.digest AND g.source=w.owner
    )) LIMIT 1`).get(digest, owner, owner);
  if (!workbook) return res.sendStatus(404);
  res.set("Content-Disposition", "attachment").type("application/octet-stream").send(Buffer.from(workbook.body));
});
app.get("/api/conference-drafts", draftGuard, (req, res) => {
  const { day, event } = req.query;
  const owner = draftOwner(req);
  if (typeof day === "string" && typeof event === "string") {
    const row = db.prepare("SELECT version, updated_at AS updatedAt, body FROM conference_drafts WHERE owner=? AND day=? AND event=?")
      .get(owner, day, event);
    if (!row) return res.sendStatus(404);
    const { writeKey, ...draft } = JSON.parse(row.body);
    return res.json({ version: row.version, updatedAt: row.updatedAt, writeKey, draft });
  }
  const drafts = db.prepare(`SELECT day, event, version, updated_at AS updatedAt,
    json_extract(body, '$.file') AS file, json_extract(body, '$.total') AS total,
    json_extract(body, '$.done') AS done, json_extract(body, '$.handoff.from') AS receivedFrom
    FROM conference_drafts WHERE owner=? ORDER BY updated_at DESC`).all(owner);
  res.json({ drafts });
});
app.post("/api/conference-drafts", draftGuard, express.json({ limit: "8mb" }), (req, res) => {
  const { day, event, version, draft, writeKey } = req.body ?? {};
  if (!validCalendarDate(day) || day > saoPauloDay() || typeof event !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(event) ||
      !Number.isSafeInteger(version) || version < 0 || (writeKey !== undefined && (typeof writeKey !== "string" || !stocktakePhotoId.test(writeKey))))
    return res.status(422).json({ message: "Identificação do rascunho inválida." });
  const owner = draftOwner(req);
  const conflict = () => res.status(409).json({ message: "Rascunho alterado em outro aparelho. Abra a versão salva antes de continuar." });
  if (draft === null) {
    const removed = db.prepare("DELETE FROM conference_drafts WHERE owner=? AND day=? AND event=? AND version=?")
      .run(owner, day, event, version);
    return removed.changes ? res.json({ removed: true }) : conflict();
  }
  const text = (value) => typeof value === "string" && value.length <= 1000;
  const qty = (value) => value === null || (Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER);
  const mode = draft?.mode ?? "mirror";
  const notes = draft?.notes ?? [];
  if (!validReceivingMode(mode) || !validConferenceNotes(notes) || (mode === "mirror" && notes.length))
    return res.status(422).json({ message: "Confira a origem da manobra e as referências de nota fiscal." });
  const noteSet = new Set(notes);
  if (!draft || draft.date !== day || !text(draft.file) ||
      !Array.isArray(draft.recs) || (mode !== "invoice" && !draft.recs.length) || draft.recs.length > 10000 ||
      draft.recs.some((row) => !row || row.day !== day || (row.event || "principal") !== event ||
        row.file !== draft.file || row.conference !== true || row.saldo !== null ||
        typeof row.code !== "string" || !/^\d{1,8}$/.test(row.code) || !qty(row.requested) || !qty(row.confirmed) ||
        !validReceiptInvoices(row, mode, noteSet) ||
        (row.workbook !== undefined && (typeof row.workbook !== "string" || !workbookDigest.test(row.workbook))) ||
        !["name", "segment", "location", "unit", "ofr", "index"].every((key) => text(row[key]))) ||
      new Set(draft.recs.map((row) => row.code)).size !== draft.recs.length)
    return res.status(422).json({ message: "A checklist do rascunho contém dados inválidos." });
  const updatedAt = new Date().toISOString();
  const body = JSON.stringify({
    date: day, event, file: draft.file, mode, notes, recs: draft.recs,
    total: draft.recs.length, done: draft.recs.filter((row) => row.confirmed !== null).length,
    writeKey,
  });
  const outcome = writeConferenceDraft(req, owner, day, event, version, body, updatedAt);
  if (outcome.status) return res.status(outcome.status).json(outcome.error);
  const { saved, existing } = outcome;
  if (saved) return res.json({ version: version + 1, updatedAt });
  return existing ? res.json(existing) : conflict();
});
const registeredConference = db.prepare(`SELECT 1 FROM inventory,
  json_each(inventory.body, '$.receipts') AS receipt
  WHERE inventory.id=1 AND json_extract(receipt.value, '$.conference')=1
  AND json_extract(receipt.value, '$.day')=?
  AND COALESCE(json_extract(receipt.value, '$.event'), 'principal')=? LIMIT 1`);
const writeDraft = db.prepare(`UPDATE conference_drafts SET version=version+1, updated_at=?,
  body=CASE WHEN json_type(body,'$.handoff')='object' THEN json_set(?,'$.handoff',json_extract(body,'$.handoff')) ELSE ? END
  WHERE owner=? AND day=? AND event=? AND version=?`);
const replayDraft = db.prepare(`SELECT version, updated_at AS updatedAt FROM conference_drafts
  WHERE owner=? AND day=? AND event=? AND version=? AND json_remove(body,'$.handoff')=?`);
function writeConferenceDraft(req, owner, day, event, version, body, updatedAt) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const assigned = assignedDraft.get(day, event);
    let outcome;
    if (!auth.allowed(req, "receipts.import") || !auth.allowed(req, "inventory.read")) {
      outcome = { status: 403, error: { message: "Seu acesso não permite gravar rascunhos de conferência." } };
    } else if (assigned && assigned.owner !== owner) {
      outcome = { status: 409, error: { code: "CONFERENCE_ASSIGNED", message: "Já há uma checklist atribuída a outro colega para esta manobra." } };
    } else if (version === 0 && registeredConference.get(day, event)) {
      outcome = { status: 409, error: { message: "A conferência desta manobra já foi registrada." } };
    } else {
      const { changes } = version === 0
        ? db.prepare("INSERT OR IGNORE INTO conference_drafts VALUES (?,?,?,1,?,?)").run(owner, day, event, updatedAt, body)
        : writeDraft.run(updatedAt, body, body, owner, day, event, version);
      outcome = changes ? { saved: true } : { existing: replayDraft.get(owner, day, event, version + 1, body) };
    }
    db.exec("COMMIT");
    return outcome;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
const finishRecord = db.prepare("SELECT fingerprint,result FROM conference_finishes WHERE owner=? AND key=?");
const saveFinishRecord = db.prepare("INSERT INTO conference_finishes VALUES (?,?,?,?)");
const savedConferenceDraft = db.prepare("SELECT version,body FROM conference_drafts WHERE owner=? AND day=? AND event=?");
function duplicateConferenceDocument(receipts, recs) {
  const digests = new Set(), identities = new Set();
  for (const row of receipts) {
    for (const line of row.invoiceLines ?? []) {
      if (!line.pdf) continue;
      digests.add(line.pdf.digest);
      identities.add(receiptPdfIdentity(line));
    }
  }
  return recs.flatMap((row) => row.invoiceLines ?? []).find((line) =>
    line.pdf && (digests.has(line.pdf.digest) || identities.has(receiptPdfIdentity(line))));
}
app.get("/api/conference-report", (req, res) => {
  if (!auth.requirePermission(req, res, "inventory.read")) return;
  const { day, event, closed } = req.query;
  if (!validCalendarDate(day) || typeof event !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(event) ||
      typeof closed !== "string" || closed.length > 32 || !Number.isFinite(Date.parse(closed)))
    return res.status(422).json({ message: "Confira a data, a manobra e a hora do fechamento." });
  const rows = JSON.parse(one.get().body).receipts.filter((row) =>
    row.conference && row.day === day && (row.event || "principal") === event && row.loaded === closed);
  if (!rows.length) return res.status(404).json({ message: "O fechamento selecionado não está no histórico." });
  const notes = rows.find((row) => row.conferenceNotes?.length)?.conferenceNotes ?? [];
  res.json({ day, event, closed, ...reconcileConference(rows, notes) });
});
const globalProgress = db.prepare(`SELECT version, updated_at AS updatedAt, json_extract(body,'$.file') AS file,
  json_extract(body,'$.total') AS total, json_extract(body,'$.done') AS done,
  json_array_length(body,'$.notes') AS notes FROM conference_drafts WHERE owner=? AND day=? AND event=?`);
function globalSummary(active) {
  if (!active) return null;
  return { id: active.id, day: active.day, event: active.event, activatedAt: active.activated_at, activatedBy: active.actor,
    ...globalProgress.get(globalOwner, active.day, active.event) };
}
app.get("/api/conference-global", (req, res) => {
  if (!auth.requirePermission(req, res, "inventory.read")) return;
  const active = activeGlobal.get();
  const summary = globalSummary(active);
  if (!summary || req.query.summary === "1") {
    const prior = !summary && typeof req.query.id === "string" && stocktakePhotoId.test(req.query.id) ?
      db.prepare("SELECT revision FROM conference_global WHERE id=? AND closed_at IS NOT NULL").get(req.query.id) : null;
    return res.json({ active: summary, ...(prior && { previousStatus: prior.revision === null ? "withdrawn" : "closed" }) });
  }
  if (summary.id === req.query.id && String(summary.version) === req.query.version) return res.status(204).end();
  const row = savedConferenceDraft.get(globalOwner, active.day, active.event);
  return res.json({ active: summary, draft: JSON.parse(row.body) });
});
app.get("/api/admin/conference-global", (req, res) => {
  if (!requireStocktakeAdmin(req, res)) return;
  res.json({ active: globalSummary(activeGlobal.get()) });
});
app.post("/api/admin/conference-global", express.json({ limit: "4kb" }), (req, res) => {
  if (!requireStocktakeAdmin(req, res)) return;
  const { day, event, version } = req.body ?? {};
  if (!validCalendarDate(day) || day > saoPauloDay() || typeof event !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(event) ||
      !Number.isSafeInteger(version) || version < 1)
    return res.status(422).json({ message: "Salve o espelho e as notas antes de ativar a manobra." });
  const owner = draftOwner(req);
  const fail = (status, message) => { throw Object.assign(Error(message), { status }); };
  db.exec("BEGIN IMMEDIATE");
  try {
    auth.assertAdmin(req);
    const active = activeGlobal.get();
    if (active) {
      if (active.day !== day || active.event !== event || active.prepared_by !== owner)
        fail(409, "Já há uma manobra global ativa. Finalize a anterior para ativar outra.");
      const summary = globalSummary(active);
      db.exec("COMMIT");
      return res.json({ active: summary });
    }
    if (registeredConference.get(day, event)) fail(409, "Essa manobra já foi concluída.");
    const draft = savedConferenceDraft.get(owner, day, event);
    if (!draft || draft.version !== version) fail(409, "A preparação mudou. Retome a versão salva antes de ativar.");
    const assigned = assignedDraft.get(day, event);
    if (assigned && assigned.owner !== owner) fail(409, "Esta manobra já está atribuída a outra conta.");
    const data = JSON.parse(draft.body);
    if (!data.recs.length) fail(422, "Inclua os materiais da manobra antes de ativar.");
    const issue = conferenceDocumentIssue(data.recs, data.notes ?? []);
    if (issue) fail(422, issue.message);
    const duplicate = duplicateConferenceDocument(JSON.parse(one.get().body).receipts, data.recs);
    if (duplicate) fail(409, `A NF ${duplicate.number} já consta em uma conferência fechada. Consulte o histórico.`);
    if (data.mode !== "invoice" && data.recs.some((row) => !row.invoiceOnly && !row.workbook))
      fail(422, "O espelho original ainda não foi guardado. Reabra o arquivo antes de ativar.");
    const addGrant = db.prepare("INSERT OR IGNORE INTO conference_workbook_grants VALUES (?,?,?,?,?)");
    for (const digest of new Set(data.recs.map((row) => row.workbook).filter(Boolean))) {
      const original = workbookOwner.get(owner, digest) ?? workbookGrant.get(owner, day, event, digest);
      if (!original) fail(409, "Associe novamente o espelho original antes de ativar.");
      addGrant.run(owner, day, event, digest, original.owner);
    }
    const at = new Date().toISOString();
    const id = randomUUID();
    db.prepare("UPDATE conference_drafts SET owner=?,version=version+1,updated_at=? WHERE owner=? AND day=? AND event=? AND version=?")
      .run(globalOwner, at, owner, day, event, version);
    db.prepare("INSERT INTO conference_global (id,day,event,prepared_by,activated_at,actor) VALUES (?,?,?,?,?,?)")
      .run(id, day, event, owner, at, actorFor(req).nome);
    const summary = globalSummary(activeGlobal.get());
    db.exec("COMMIT");
    res.json({ active: summary });
  } catch (error) {
    db.exec("ROLLBACK");
    if (!error.status) throw error;
    res.status(error.status).json({ message: error.message });
  }
});
app.post("/api/admin/conference-global/withdraw", express.json({ limit: "4kb" }), (req, res) => {
  if (!requireStocktakeAdmin(req, res)) return;
  const { id, version } = req.body ?? {};
  if (typeof id !== "string" || !stocktakePhotoId.test(id) || !Number.isSafeInteger(version) || version < 1)
    return res.status(422).json({ message: "Atualize a checklist antes de recolher a manobra." });
  const owner = draftOwner(req);
  const fail = (status, message) => { throw Object.assign(Error(message), { status }); };
  db.exec("BEGIN IMMEDIATE");
  try {
    auth.assertAdmin(req);
    const prior = db.prepare("SELECT * FROM conference_global WHERE id=?").get(id);
    if (!prior || prior.prepared_by !== owner) fail(403, "A conta que publicou a manobra pode recolhê-la para correção.");
    if (prior.closed_at) {
      if (prior.revision !== null) fail(409, "Esta manobra já foi finalizada.");
    } else {
      const now = new Date().toISOString();
      const changes = db.prepare("UPDATE conference_drafts SET owner=?,version=version+1,updated_at=? WHERE owner=? AND day=? AND event=? AND version=?")
        .run(owner, now, globalOwner, prior.day, prior.event, version).changes;
      if (!changes) fail(409, "A equipe alterou a checklist. Revise a versão atual antes de recolher.");
      db.prepare("UPDATE conference_global SET closed_at=? WHERE id=?").run(now, id);
    }
    db.exec("COMMIT");
    res.json({ day: prior.day, event: prior.event });
  } catch (error) {
    db.exec("ROLLBACK");
    if (!error.status) throw error;
    res.status(error.status).json({ message: error.message });
  }
});
app.post("/api/conference-global/lines", draftGuard, express.json({ limit: "4kb" }), (req, res) => {
  const { id, key, code, note = null, before, confirmed } = req.body ?? {};
  const validQuantity = (value) => value === null || invoiceQuantity(value);
  if (!req.user || typeof id !== "string" || !stocktakePhotoId.test(id) || typeof key !== "string" || !stocktakePhotoId.test(key) ||
      typeof code !== "string" || !/^\d{1,8}$/.test(code) || (note !== null && (typeof note !== "string" || note.length > 36)) ||
      !validQuantity(before) || !validQuantity(confirmed))
    return res.status(422).json({ message: "Confira o código, a nota e a quantidade recebida." });
  const actor = actorFor(req);
  const fingerprint = createHash("sha256").update(JSON.stringify([code, note, before, confirmed])).digest("hex");
  const fail = (status, message) => { throw Object.assign(Error(message), { status }); };
  db.exec("BEGIN IMMEDIATE");
  try {
    if (!auth.allowed(req, "receipts.import") || !auth.allowed(req, "inventory.read")) fail(403, "Seu acesso não permite conferir manobras.");
    const replay = db.prepare("SELECT fingerprint FROM conference_global_edits WHERE session_id=? AND actor_id=? AND key=?").get(id, actor.id, key);
    if (replay) {
      if (replay.fingerprint !== fingerprint) fail(409, "Este envio já foi usado para outra conferência.");
      db.exec("COMMIT");
      return res.json({ saved: true });
    }
    const active = activeGlobal.get();
    if (active?.id !== id) fail(409, "A manobra global já foi concluída ou mudou. Atualize a checklist.");
    const info = savedConferenceDraft.get(globalOwner, active.day, active.event);
    const draft = JSON.parse(info.body);
    const row = draft.recs.find((entry) => entry.code === code);
    const line = note === null ? (row?.invoiceLines?.length ? null : row) : row?.invoiceLines?.find((entry) => entry.number === note);
    if (!line) fail(422, "Esta linha ou nota não faz parte da manobra ativa.");
    if (line.confirmed !== before && line.confirmed !== confirmed)
      fail(409, "Outro colega já conferiu esta linha. Confira o valor atualizado antes de editar novamente.");
    const at = new Date().toISOString();
    if (line.confirmed !== confirmed) {
      line.confirmed = confirmed;
      if (note !== null) row.confirmed = invoiceReceived(row.invoiceLines);
      if (!validReceiptInvoices(row, draft.mode || "mirror")) fail(422, "A soma das quantidades das notas está fora do limite aceito.");
      draft.done = draft.recs.filter((entry) => entry.confirmed !== null).length;
      (draft.lastEditors ??= {})[code + "|" + (note ?? "")] = { name: actor.nome, at };
      db.prepare("UPDATE conference_drafts SET version=version+1, updated_at=?, body=? WHERE owner=? AND day=? AND event=?")
        .run(at, JSON.stringify(draft), globalOwner, active.day, active.event);
    }
    db.prepare("INSERT INTO conference_global_edits VALUES (?,?,?,?,?,?,?,?,?)").run(id, key, actor.id, fingerprint, code, note, confirmed, at, actor.nome);
    db.exec("COMMIT");
    res.json({ saved: true });
  } catch (error) {
    db.exec("ROLLBACK");
    if (!error.status) throw error;
    res.status(error.status).json({ message: error.message });
  }
});
app.get("/api/conference-colleagues", draftGuard, (req, res) => {
  if (!req.user) return res.status(403).json({ message: "Use uma conta da equipe para transferir uma checklist." });
  res.json({ users: auth.conferenceColleagues(req.user.id) });
});
app.post("/api/conference-handoffs", draftGuard, express.json({ limit: "4kb" }), (req, res) => {
  const { key, day, event, version, recipient, note = "" } = req.body ?? {};
  const owner = req.user?.id;
  if (!owner) return res.status(403).json({ message: "Use uma conta da equipe para transferir uma checklist." });
  if (typeof key !== "string" || !stocktakePhotoId.test(key) || typeof recipient !== "string" || !stocktakePhotoId.test(recipient) ||
      !validCalendarDate(day) || typeof event !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(event) ||
      !Number.isSafeInteger(version) || version < 1 || typeof note !== "string" || note.length > 200)
    return res.status(422).json({ message: "Confira a manobra, a versão e a pessoa que vai receber a checklist." });
  const fingerprint = createHash("sha256").update(JSON.stringify([day, event, version, recipient, note.trim()])).digest("hex");
  const fail = (status, message) => { throw Object.assign(Error(message), { status }); };
  db.exec("BEGIN IMMEDIATE");
  try {
    if (!auth.allowed(req, "receipts.import") || !auth.allowed(req, "inventory.read")) fail(403, "Seu acesso não permite transferir a checklist.");
    const previous = db.prepare("SELECT fingerprint,result FROM conference_handoffs WHERE owner=? AND key=?").get(owner, key);
    if (previous) {
      if (previous.fingerprint !== fingerprint) fail(409, "Este envio corresponde a outra transferência.");
      db.exec("COMMIT");
      return res.type("json").send(previous.result);
    }
    const target = auth.conferenceColleagues(owner, recipient)[0];
    if (!target) fail(422, "Escolha uma pessoa ativa com permissão para conferir recebimentos.");
    const draft = savedConferenceDraft.get(owner, day, event);
    if (!draft || draft.version !== version) fail(409, "A checklist mudou. Retome a versão salva antes de transferir.");
    if (savedConferenceDraft.get(recipient, day, event)) fail(409, "A pessoa já tem um rascunho desta manobra. Revise os dois antes de transferir.");
    const assigned = assignedDraft.get(day, event);
    if (assigned && assigned.owner !== owner)
      fail(409, "Já há uma checklist atribuída a outro colega para esta manobra.");
    if (registeredConference.get(day, event)) fail(409, "A conferência desta manobra já foi registrada.");
    const data = JSON.parse(draft.body);
    if (!data.recs.length) fail(422, "Inclua pelo menos um item antes de transferir a checklist.");
    if (data.mode !== "invoice" && data.recs.some((row) => !row.invoiceOnly && !row.workbook))
      fail(422, "Guarde o espelho original antes de transferir a checklist.");
    const addGrant = db.prepare("INSERT OR IGNORE INTO conference_workbook_grants VALUES (?,?,?,?,?)");
    for (const digest of new Set(data.recs.map((row) => row.workbook).filter(Boolean))) {
      const origin = workbookOwner.get(owner, digest) ?? workbookGrant.get(owner, day, event, digest);
      if (!origin) fail(409, "Associe novamente o espelho original antes de transferir.");
      addGrant.run(owner, day, event, digest, origin.owner);
    }
    const at = new Date().toISOString();
    delete data.writeKey;
    data.handoff = { from: actorFor(req).nome, to: target.name, note: note.trim(), at };
    const updated = db.prepare("UPDATE conference_drafts SET owner=?,version=version+1,updated_at=?,body=? WHERE owner=? AND day=? AND event=? AND version=?")
      .run(recipient, at, JSON.stringify(data), owner, day, event, version);
    if (!updated.changes) fail(409, "A checklist mudou. Retome a versão salva antes de transferir.");
    const result = JSON.stringify({ day, event, version: version + 1, handoff: data.handoff });
    db.prepare("INSERT INTO conference_handoffs VALUES (?,?,?,?,?,?,?)").run(owner, key, recipient, day, event, fingerprint, result);
    db.exec("COMMIT");
    res.type("json").send(result);
  } catch (error) {
    db.exec("ROLLBACK");
    if (!error.status) throw error;
    res.status(error.status).json({ message: error.message });
  }
});
function manualReceiptOverlap(audit, codes, day) {
  const reset = receiptResetAt(audit);
  const relevant = audit.filter((row) => ["Entrada manual", "Reversão de entrada física"].includes(row.action) && (!reset || row.at > reset));
  const events = relevant.map((row) => {
    let detail = {};
    try { detail = JSON.parse(row.detail) ?? {}; } catch {}
    return { row, id: detail.operationId, day: detail.referencia || detail.day || saoPauloDay(new Date(row.at)) };
  });
  const reversals = new Set(events.filter(({ row, id }) => row.action === "Reversão de entrada física" && id).map(({ id }) => id));
  return [...new Set(events.filter(({ row, id, day: date }) => row.action === "Entrada manual" &&
    date === day && codes.has(row.code) && !reversals.has(id)).map(({ row }) => row.code))];
}
app.post("/api/conference-finish", draftGuard, express.json({ limit: "2mb" }), (req, res) => {
  const { key, day, event, version, attentionReviewed = [], afterCounts = [], globalId, returnWorkbook } = req.body ?? {};
  const validRefs = (rows) => Array.isArray(rows) && rows.length <= 10000 && rows.every((row) =>
    typeof row?.code === "string" && /^\d{1,8}$/.test(row.code) &&
    (row.at === null || (typeof row.at === "string" && Number.isFinite(Date.parse(row.at)))));
  if (typeof key !== "string" || !stocktakePhotoId.test(key) || typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      typeof event !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(event) || !Number.isSafeInteger(version) || version < 1 ||
      (globalId !== undefined && (typeof globalId !== "string" || !stocktakePhotoId.test(globalId))) ||
      (returnWorkbook !== undefined && returnWorkbook !== true) ||
      !validRefs(attentionReviewed) || !validRefs(afterCounts))
    return res.status(422).json({ message: "Confira a referência e a versão da checklist." });
  if (globalId && !requireStocktakeAdmin(req, res)) return;
  if (req.originalUrl.startsWith("/api/admin/prep/") && !globalId) return res.sendStatus(403);
  const owner = globalId ? globalOwner : draftOwner(req);
  const fingerprint = createHash("sha256").update(JSON.stringify([day, event, version, attentionReviewed, afterCounts,
    ...(globalId ? [globalId] : []), ...(returnWorkbook ? [true] : [])])).digest("hex");
  const conflict = (message, codes) => Object.assign(Error(message), { status: 409, codes });
  db.exec("BEGIN IMMEDIATE");
  try {
    if (!auth.allowed(req, "receipts.import") || !auth.allowed(req, "inventory.read")) {
      db.exec("ROLLBACK");
      return res.sendStatus(403);
    }
    const previous = finishRecord.get(owner, key);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw conflict("Este identificador pertence a outro fechamento.");
      db.exec("COMMIT");
      return res.type("json").send(previous.result);
    }
    const active = globalId && activeGlobal.get();
    if (globalId && (active?.id !== globalId || active?.day !== day || active?.event !== event))
      throw conflict("A manobra global já foi concluída ou mudou.");
    const current = one.get();
    const stock = JSON.parse(current.body);
    if (stock.receipts.some((row) => row.conference && row.day === day && (row.event || "principal") === event))
      throw conflict("A conferência desta manobra já foi registrada. Abra o resultado em Manobras concluídas.");
    const assigned = assignedDraft.get(day, event);
    if (assigned && assigned.owner !== owner) throw conflict("Já há uma checklist atribuída a outro colega para esta manobra.");
    const draft = savedConferenceDraft.get(owner, day, event);
    if (!draft || draft.version !== version) throw conflict("A checklist mudou. Retome a versão salva antes de finalizar.");
    const { file, recs, mode = "mirror", notes = [], handoff } = JSON.parse(draft.body);
    if (!recs.length || recs.some((row) => row.confirmed === null)) throw conflict("Inclua e confira todos os itens antes de finalizar.");
    if ((returnWorkbook || globalId) && mode !== "invoice") {
      const sources = new Set(recs.filter((row) => !row.invoiceOnly).map((row) => row.workbook));
      if (sources.size !== 1 || sources.has(undefined))
        throw conflict("Associe o espelho original a todos os itens da planilha antes de finalizar.");
    }
    const documentIssue = conferenceDocumentIssue(recs, notes);
    if (documentIssue) throw conflict(documentIssue.message, documentIssue.codes);
    const duplicate = duplicateConferenceDocument(stock.receipts, recs);
    if (duplicate) throw conflict(`A NF ${duplicate.number} já consta em uma conferência fechada. Consulte o histórico antes de registrar outra entrada.`);
    const reviewed = new Map(attentionReviewed.map(({ code, at }) => [code, at]));
    const tracking = new Map((stock.attention ?? []).filter((item) => !item.done).map((item) => [item.code, item.at]));
    const freshAttention = recs.filter(({ code }) => tracking.has(code) && reviewed.get(code) !== tracking.get(code));
    if (freshAttention.length) throw conflict("Há itens de Atenção para revisar. Confira a lista antes de gravar.", freshAttention.map((row) => row.code));
    const positives = new Set(recs.filter((row) => row.confirmed > 0).map((row) => row.code));
    const overlap = manualReceiptOverlap(stock.audit, positives, day);
    if (overlap.length) throw conflict("Há entrada manual na mesma data para itens da checklist. Revise as movimentações antes de concluir.", overlap);
    const confirmedCounts = new Map(afterCounts.map(({ code, at }) => [code, at]));
    const items = new Map(stock.items.map((item) => [item.code, item]));
    const rows = recs.map((row, index) => {
      const item = items.get(row.code);
      const receipt = { ...row, receivingMode: mode };
      delete receipt.afterPhysicalCount;
      delete receipt.conferenceNotes;
      delete receipt.conferenceHandoff;
      if (index === 0 && notes.length) receipt.conferenceNotes = notes;
      if (index === 0 && handoff) receipt.conferenceHandoff = { from: handoff.from, to: handoff.to, at: handoff.at };
      if (row.confirmed > 0 && physicalCountDay(item) === day) {
        if (!confirmedCounts.has(row.code) || confirmedCounts.get(row.code) !== (item.ft ?? null))
          throw conflict("O físico deste material foi contado. Atualize o estoque e confirme a ordem das operações.", [row.code]);
        receipt.afterPhysicalCount = true;
      }
      return receipt;
    });
    const updatedAt = new Date().toISOString();
    let next;
    try {
      next = applyChanges(stock, { items: [], receipts: rows, audit: [], batches: [{ day, file, count: rows.length, loaded: updatedAt }] }, actorFor(req), updatedAt);
      if (!validBackup(next, pdfCatalog())) throw Error("O saldo ou o cadastro da conferência está incompatível.");
    } catch (error) {
      throw conflict(error.message);
    }
    const publishWorkbook = db.prepare("UPDATE conference_workbooks SET published=1 WHERE owner=? AND digest=?");
    for (const digest of new Set(rows.map((row) => row.workbook).filter(Boolean))) {
      const origin = workbookOwner.get(owner, digest) ?? workbookGrant.get(owner, day, event, digest);
      if (!origin || !publishWorkbook.run(origin.owner, digest).changes) throw conflict("O espelho original não está associado à checklist.");
    }
    if (!update.run(JSON.stringify(next), updatedAt, current.rev).changes) throw conflict("O estoque mudou. Tente novamente.");
    db.prepare("DELETE FROM conference_drafts WHERE owner=? AND day=? AND event=?").run(owner, day, event);
    if (globalId) db.prepare("UPDATE conference_global SET closed_at=?,revision=? WHERE id=?").run(updatedAt, current.rev + 1, globalId);
    auth.recordAuthor(req, current.rev + 1, updatedAt, "conference");
    const result = JSON.stringify({ day, event, revision: current.rev + 1, updatedAt, count: rows.length });
    saveFinishRecord.run(owner, key, fingerprint, result);
    db.exec("COMMIT");
    res.type("json").send(result);
  } catch (error) {
    db.exec("ROLLBACK");
    if (!error.status) throw error;
    res.status(error.status).json({ message: error.message, codes: error.codes });
  }
});
let activeNoteReads = 0;
app.post("/api/transfer-note-pdf", draftGuard, express.raw({ type: "application/pdf", limit: "10mb" }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.subarray(0, 5).toString() !== "%PDF-")
    return res.status(422).json({ message: "Selecione o PDF do formulário de transferência." });
  if (activeNoteReads >= 3) return res.status(429).json({ message: "Há notas em leitura. Aguarde alguns instantes e tente novamente." });
  activeNoteReads++;
  try {
    res.json(await readTransferNotePdf(req.body));
  } catch (error) {
    res.status(422).json({ message: error.message || "Não foi possível validar a nota inteira." });
  } finally {
    activeNoteReads--;
  }
});
let pdfBusy = false;
app.post("/api/stock-pdf", (req, res, next) => {
  if (auth.requirePermission(req, res, req.query.purpose === "lookup" ? "inventory.read" : "inventory.write")) next();
}, express.raw({ type: "application/pdf", limit: "10mb" }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.subarray(0, 5).toString() !== "%PDF-")
    return res.status(422).json({ message: "Selecione um PDF de Saldo de Estoque." });
  if (pdfBusy) return res.status(429).json({ message: "Aguarde a leitura em andamento e tente novamente." });
  pdfBusy = true;
  try {
    const digest = createHash("sha256").update(req.body).digest("hex");
    const { date, reportedAt, pages, balances, descriptions } = await readStockPdf(req.body);
    if (!validCalendarDate(date)) throw Error("A referência do relatório está inválida.");
    if (req.query.purpose === "lookup") {
      return res.json({ date, reportedAt, pages, items: [...balances].map(([code, balance]) => ({ code, balance, ...descriptions.get(code) })) });
    }
    const current = one.get();
    const state = JSON.parse(current.body);
    const catalog = new Set(state.items.map((row) => row.code));
    const absentSlo = officialSloCatalog.filter((row) => !catalog.has(row.code));
    const restoreSlo = absentSlo.some((row) => balances.has(row.code)) ? absentSlo : [];
    const officialAdditions = new Map(restoreSlo.map((row) => [row.code, row]));
    const knownPdfCodes = pdfCatalog();
    const previousCatalog = new Map(knownPdfCodes.map((row) => [row.code, row]));
    const unknown = [...balances.keys()].filter((code) => !catalog.has(code))
      .map((code) => ({ code, ...descriptions.get(code), ...previousCatalog.get(code), ...officialAdditions.get(code) }));
    const preserved = state.items.filter((row) => row.s !== null && !balances.has(row.code)).length;
    const previous = state.audit.findLast((event) => event.action === "Importação diária de saldo sistêmico" &&
      event.detail.startsWith(date + " "));
    const previousDigest = previous?.detail.match(/SHA-256 ([a-f0-9]{64})$/)?.[1] ?? null;
    const already = previousDigest === digest;
    const replacement = !!previous && !already;
    const latestDate = state.audit.findLast((event) => event.action === "Importação diária de saldo sistêmico")?.detail.slice(0, 10);
    const previousPrint = previous?.detail.match(/Emitido em (\S+) ·/)?.[1];
    const newerCodes = state.items.filter((row) => balances.has(row.code) && row.sd && row.sd > date).length;
    const dateRestriction = date > saoPauloDay() ? "O relatório tem data futura." :
      newerCodes ? `${newerCodes} códigos já têm saldo sistêmico com referência posterior. Use um relatório mais recente.` :
      latestDate && latestDate > date ? `Já foi gravado um relatório sistêmico com data posterior a ${date}.` :
      reportedAt && previousPrint && reportedAt < previousPrint ? "Já foi gravado um relatório emitido mais tarde nessa data." : "";
    const canReplace = !!req.bootstrap || !!req.permissions?.["backup.restore"];
    const changedRows = state.items.filter((row) => balances.has(row.code) && balances.get(row.code) !== row.s);
    const balanceChanges = changedRows.slice(0, 12).map(({ code, name, s }) => ({
      code, name, before: s, after: balances.get(code),
    }));
    const changed = changedRows.length;
    const incomplete = unknown.filter((row) => !row.name).map((row) => row.code);
    const missingOfficial = restoreSlo.filter((row) => !balances.has(row.code));
    const preview = { date, reportedAt, dateRestriction, pages, items: balances.size, preserved, changed, newCodes: unknown.length,
      officialCatalogRestored: missingOfficial.length, balanceChanges,
      unknown: unknown.slice(0, 12).map(({code, name, unit}) => ({ code, name, unit })),
      incomplete, revision: current.rev, digest, already, replacement, canReplace };
    if (req.query.apply !== "1") return res.json(preview);
    if (!auth.requirePermission(req, res, "inventory.write")) return;
    if (String(current.rev) !== req.query.revision || digest !== req.query.digest)
      return res.status(409).json({ message: "O estoque ou o arquivo mudou. Gere a prévia novamente." });
    if (dateRestriction || already)
      return res.status(422).json({ message: already ? "O PDF deste dia já foi gravado." : dateRestriction });
    if (replacement && !auth.requirePermission(req, res, "backup.restore")) return;
    if (replacement && req.query.replace !== "1")
      return res.status(422).json({ message: "Confirme a correção do saldo já importado nessa data." });
    if (incomplete.length || (unknown.length && req.query.addCodes !== "1"))
      return res.status(422).json({ message: incomplete.length
        ? `Descrição ausente para os códigos ${incomplete.slice(0, 8).join(", ")}. Confira o relatório de origem.`
        : "Confirme a inclusão dos novos códigos identificados no PDF." });
    const at = new Date().toISOString();
    const additions = unknown.filter(({ code }) => !officialAdditions.has(code)).map(({ code, name, unit }) => previousCatalog.get(code) ?? {
      code, name, p12: "", segment: unit ?? "", group: "RELATÓRIO SLO", family: "",
      subs: [], extra: [], members: [], cd30: null, hist: null, factor: null,
    });
    state.items.push(...[...restoreSlo, ...additions].map((row) => ({
      ...row, s: null, sd: null, st: null, source: null,
      f: 0, fd: date, ft: null, fsource: null, manual: null, monitor: "Auto",
    })));
    for (const row of state.items) {
      const balance = balances.get(row.code);
      if (balance === undefined) continue;
      row.s = balance;
      row.sd = date;
      row.st = at;
      row.source = "Espelho";
      row.sCountDay = date;
    }
    const actor = actorFor(req);
    state.audit.push({ at, action: "Importação diária de saldo sistêmico", code: "",
      detail: `${date} · ${pages} páginas · ${balances.size} códigos no PDF · ${changed} alterados · ${preserved} saldos de códigos ausentes preservados · ${unknown.length} novos no relatório${missingOfficial.length ? " · " + missingOfficial.length + " recuperados do catálogo" : ""}${previousDigest ? " · Corrige " + previousDigest : ""}${reportedAt ? " · Emitido em " + reportedAt : ""} · SHA-256 ${digest}`, actor });
    if (!validBackup(state, [...knownPdfCodes, ...additions])) throw Error("O conjunto de saldos não passou na validação do estoque.");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("INSERT OR IGNORE INTO restore_backups VALUES (?,?,?)").run(current.rev, at, current.body);
      if (!update.run(JSON.stringify(state), at, current.rev).changes) {
        db.exec("ROLLBACK");
        return res.status(409).json({ message: "O estoque mudou. Gere a prévia novamente." });
      }
      for (const row of additions)
        db.prepare("INSERT OR IGNORE INTO pdf_catalog VALUES (?,?)").run(row.code, JSON.stringify(row));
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
  const { revision, delta, restore, attentionReviewed } = req.body || {};
  if (
    !restore &&
    (!delta ||
      !Array.isArray(delta.items) ||
      !Array.isArray(delta.receipts) ||
      delta.receipts.some((row) => !row || typeof row.code !== "string" || row.conferenceHandoff !== undefined) ||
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
  const updatedAt = new Date().toISOString();
  let state;
  try {
    if (restore) state = restore;
    else {
      const previous = JSON.parse(current.body);
      if (delta.receipts.length) {
        const tracked = new Map((previous.attention ?? []).filter((item) => !item.done).map((item) => [item.code, item.at]));
        const reviewed = new Map(Array.isArray(attentionReviewed)
          ? attentionReviewed.map((item) => [item?.code, item?.at])
          : []);
        if (delta.receipts.some(({ code }) => tracked.has(code) && reviewed.get(code) !== tracked.get(code)))
          return res.status(409).json({ message: "Há itens de Atenção para revisar. Atualize a conferência antes de gravar." });
      }
      state = applyChanges(previous, delta, actorFor(req), updatedAt);
    }
    if (!validBackup(state, pdfCatalog())) return res.sendStatus(422);
  } catch {
    return res.sendStatus(422);
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    if (!restore && delta.receipts.some((row) => assignedDraft.get(row.day, row.event || "principal"))) {
      db.exec("ROLLBACK");
      return res.status(409).json({ message: "Esta manobra foi transferida. Finalize pelo rascunho atribuído para registrar o recebimento." });
    }
    if (restore && !isDeepStrictEqual(restore, JSON.parse(current.body)) &&
        (hasRecoveryDependencies.get().present || restore.receipts.some((row) => row.workbook || (row.conference && row.loaded)) ||
        restore.attention?.some((item) => item.sources?.some((source) => source.kind === "stocktake")))) {
      db.exec("ROLLBACK");
      return res.status(409).json({ code: "DATABASE_RECOVERY_REQUIRED",
        message: "Para restaurar este estoque junto com os registros da operação, use uma cópia do banco completo." });
    }
    const conferences = new Map();
    if (!restore) {
      for (const row of delta.receipts.filter((row) => row.conference)) {
        const key = row.day + "|" + (row.event || "principal");
        if (!conferences.has(key)) conferences.set(key, []);
        conferences.get(key).push(row);
      }
      const findDraft = db.prepare("SELECT body FROM conference_drafts WHERE owner=? AND day=? AND event=?");
      for (const rows of conferences.values()) {
        const { day, event } = rows[0];
        const stored = findDraft.get(draftOwner(req), day, event || "principal");
        if (!stored) continue;
        const keys = new Set(JSON.parse(stored.body).recs.map(receiptKey));
        if (keys.size === rows.length && rows.every((row) => keys.has(receiptKey(row)))) continue;
        db.exec("ROLLBACK");
        return res.status(409).json({ message: "A checklist mudou em outro aparelho. Retome o rascunho salvo antes de finalizar." });
      }
    }
    const workbooks = new Set([...conferences.values()].flat().map((row) => row.workbook).filter(Boolean));
    const publishWorkbook = db.prepare("UPDATE conference_workbooks SET published=1 WHERE owner=? AND digest=?");
    for (const digest of workbooks) {
      if (!publishWorkbook.run(draftOwner(req), digest).changes) {
        db.exec("ROLLBACK");
        return res.status(409).json({ message: "O espelho original não está associado a esta conferência." });
      }
    }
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
    if (conferences.size) {
      const removeDraft = db.prepare("DELETE FROM conference_drafts WHERE owner=? AND day=? AND event=?");
      for (const [{ day, event }] of conferences.values())
        removeDraft.run(draftOwner(req), day, event || "principal");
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
    if (!validBackup(state, pdfCatalog())) throw Error("Estado incompatível com o cadastro.");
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
