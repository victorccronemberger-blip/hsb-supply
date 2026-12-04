import { createHash, randomUUID } from "node:crypto";
import { chmodSync, closeSync, createReadStream, fsyncSync, mkdtempSync, openSync, realpathSync, renameSync, rmSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";

const database = "supply.sqlite";
const dataTables = ["users", "user_permissions", "pdf_catalog", "conference_drafts", "conference_workbooks",
  "conference_finishes", "conference_handoffs", "conference_workbook_grants", "conference_global", "conference_global_edits", "movement_requests", "stocktakes", "stocktake_photos",
  "stocktake_reviews", "operation_authors"];

export async function createDatabaseBackup(dataDirectory, destination) {
  if (!dataDirectory || !destination || ![dataDirectory, destination].every(isAbsolute))
    throw Error("Informe HSB_DATA_DIR e um diretório de destino privado, ambos com caminhos absolutos.");
  const sourceDirectory = realpathSync(dataDirectory);
  const outputDirectory = realpathSync(destination);
  const fromSource = relative(sourceDirectory, outputDirectory);
  if (!fromSource || (!isAbsolute(fromSource) && fromSource !== ".." && !fromSource.startsWith(`..${sep}`)) ||
      outputDirectory.split(sep).some((part) => /^(?:public(?:_html)?|hbuilds)$/i.test(part)))
    throw Error("Escolha um destino privado fora do diretório do banco e das versões do site.");

  const staging = mkdtempSync(join(outputDirectory, ".cyara-snapshot-"));
  const sourceFile = join(sourceDirectory, database);
  const snapshotFile = join(staging, database);
  try {
    const source = new DatabaseSync(sourceFile, { readOnly: true });
    try {
      source.exec("PRAGMA busy_timeout=5000");
      await backup(source, snapshotFile);
    } finally {
      source.close();
    }
    chmodSync(snapshotFile, 0o600);
    const snapshot = new DatabaseSync(snapshotFile);
    let inventory;
    try {
      const tables = new Set(snapshot.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(({ name }) => name));
      if (!dataTables.every((name) => tables.has(name))) throw Error("Banco de origem incompleto para a recuperação do Cyara.");
      // A base restaurada exige novo login e nunca reativa os cookies antigos.
      snapshot.exec("PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON; DELETE FROM sessions; DELETE FROM auth_limits;");
      if (snapshot.prepare("PRAGMA integrity_check").all().some((row) => row.integrity_check !== "ok") ||
          snapshot.prepare("PRAGMA foreign_key_check").get()) throw Error("A cópia falhou na verificação de integridade do SQLite.");
      inventory = snapshot.prepare("SELECT rev, updated_at AS updatedAt FROM inventory WHERE id=1").get();
      if (!inventory) throw Error("Estado do estoque ausente no banco de origem.");
    } finally {
      snapshot.close();
    }
    const fd = openSync(snapshotFile, "r+");
    try { fsyncSync(fd); } finally { closeSync(fd); }
    const checksum = createHash("sha256");
    for await (const bytes of createReadStream(snapshotFile)) checksum.update(bytes);
    const createdAt = new Date().toISOString();
    const completed = join(outputDirectory, `cyara-${createdAt.replaceAll(":", "-")}-r${inventory.rev}-${randomUUID().slice(0, 8)}`);
    renameSync(staging, completed);
    return { file: join(completed, database), revision: inventory.rev, updatedAt: inventory.updatedAt,
      createdAt, sha256: checksum.digest("hex") };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
