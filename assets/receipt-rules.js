const receiptDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
});
export const receiptResetAt = (audit) => audit.findLast((event) =>
  ["Reinício do estoque pelo PDF", "Zeragem geral do estoque"].includes(event.action))?.at ?? null;
export function receiptResetDay(audit) {
  const at = receiptResetAt(audit);
  return at && Number.isFinite(Date.parse(at)) ? receiptDate.format(new Date(at)) : null;
}
export const receiptIdentity = (r) =>
  r.day + "|" + r.code + "|" + (r.event || "principal");
export function latestReceipts(rows) {
  return [...new Map(rows.map((row) => [receiptIdentity(row), row])).values()];
}
export function hasReceiptShortfall(row) {
  return (Number.isFinite(row.requested) && Number.isFinite(row.confirmed) && row.confirmed < row.requested) ||
    !!row.invoiceLines?.some((line) => Number.isFinite(line.confirmed) && line.confirmed < line.expected);
}
export function stocktakeClosingDifference(entry) {
  return Number.isFinite(entry?.systemAtClose) && Number.isFinite(entry.qty) ?
    Number((entry.qty - entry.systemAtClose).toFixed(6)) || 0 : null;
}
export const attentionSourceKey = (source) => source.kind === "stocktake" ? `stocktake:${source.id}` :
  JSON.stringify(["receipt", source.day, source.event, source.loaded]);
export function validAttentionSources(sources) {
  if (!Array.isArray(sources) || sources.length > 40) return false;
  const allowed = sources.every((item) => item && (item.kind === "stocktake" ?
    typeof item.id === "string" && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(item.id) :
    item.kind === "receipt" && typeof item.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.day) &&
      typeof item.event === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(item.event) &&
      typeof item.loaded === "string" && item.loaded.length <= 32 && Number.isFinite(Date.parse(item.loaded))));
  return allowed && new Set(sources.map(attentionSourceKey)).size === sources.length;
}
export const physicalCountDay = (item) =>
  item?.fCountDay || (item?.fsource === "Manual" ? item.fd : null);
export const receivingModes = Object.freeze({ mirror: "Espelho", invoice: "Nota fiscal", mixed: "Espelho + notas" });
export const validReceivingMode = (mode) => typeof mode === "string" && Object.hasOwn(receivingModes, mode);
export const invoiceReference = (value) => String(value ?? "").trim().replace(/\s+/g, " ").toUpperCase();
const validInvoice = (value) => typeof value === "string" && value === invoiceReference(value) && /\d/.test(value) &&
  /^[\p{L}\p{N} ./_-]{1,36}$/u.test(value);
export const validConferenceNotes = (notes) => Array.isArray(notes) && notes.length <= 500 &&
  notes.every(validInvoice) && new Set(notes).size === notes.length;
export const invoiceQuantity = (value) => Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER && Number(value.toFixed(6)) === value;
export const invoiceSum = (lines, field) => Number(lines.reduce((total, line) => total + line[field], 0).toFixed(6));
export const invoiceReceived = (lines) => lines.some((line) => line.confirmed === null) ? null : invoiceSum(lines, "confirmed");
const receivedDifference = (declared, received) => Number((declared - received).toFixed(6));
export function reconcileConference(rows, notes = []) {
  const shortages = [], overages = [], mirror = [];
  const linkedNotes = new Set();
  for (const row of rows) {
    const lines = row.invoiceLines ?? [];
    for (const line of lines) {
      linkedNotes.add(line.number);
      const declared = line.pdf ? invoiceSum(line.pdf.lines, "quantity") : line.expected;
      if (!invoiceQuantity(declared) || !invoiceQuantity(line.confirmed)) continue;
      const difference = receivedDifference(declared, line.confirmed);
      if (!difference) continue;
      (difference > 0 ? shortages : overages).push({
        note: line.number, code: row.code, name: row.name, unit: line.unit ?? "",
        declared, received: line.confirmed, quantity: Math.abs(difference),
        control: line.pdf?.control ?? "", issuedAt: line.pdf?.issuedAt ?? null,
        pages: [...new Set(line.pdf?.lines.map(({ page }) => page) ?? [])],
        sourceLines: line.pdf?.lines ?? [],
        origin: line.pdf ? "PDF" : "Manual",
      });
    }
    if (row.receivingMode === "invoice" || row.invoiceOnly || !Number.isFinite(row.requested) || !Number.isFinite(row.confirmed)) continue;
    const difference = receivedDifference(row.requested, row.confirmed);
    if (difference) mirror.push({ code: row.code, name: row.name, unit: row.unit || "",
      requested: row.requested, received: row.confirmed, difference, notes: lines.map(({ number }) => number) });
  }
  const byNote = (a, b) => a.note.localeCompare(b.note, "pt-BR", { numeric: true }) || a.code.localeCompare(b.code, "pt-BR", { numeric: true });
  return { shortages: shortages.sort(byNote), overages: overages.sort(byNote), mirror,
    unlinkedNotes: notes.filter((note) => !linkedNotes.has(note)) };
}
export const receiptPdfIdentity = (line) => line.pdf ?
  [line.number, line.pdf.control, line.pdf.issuedAt].join("|") : "";
function validInvoicePdf(source) {
  return source && typeof source.digest === "string" && /^[a-f0-9]{64}$/.test(source.digest) &&
    typeof source.control === "string" && /^\d{1,24}$/.test(source.control) &&
    typeof source.issuedAt === "string" && Number.isFinite(Date.parse(source.issuedAt)) &&
    (source.itemCount === undefined || (Number.isInteger(source.itemCount) && source.itemCount > 0 && source.itemCount <= 10000)) &&
    (source.lineCount === undefined || (Number.isInteger(source.lineCount) && source.lineCount > 0 && source.lineCount <= 10000)) &&
    Array.isArray(source.lines) && source.lines.length > 0 && source.lines.length <= 1000 &&
    source.lines.every((line) => line && Number.isInteger(line.page) && line.page > 0 && line.page <= 100 &&
      (line.ordinal === undefined || (Number.isInteger(line.ordinal) && line.ordinal > 0 && line.ordinal <= 10000)) && invoiceQuantity(line.quantity));
}
const invoiceUnitKey = (unit) => unit.trim().normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\.$/, "")
  .replace(/^(und|unid|unidade|unidades)$/, "un");
export function validReceiptInvoices(row, mode, notes) {
  const lines = row.invoiceLines === undefined ? [] : row.invoiceLines;
  if (!validReceivingMode(mode) || !Array.isArray(lines) || lines.length > 100 ||
      (row.invoiceOnly !== undefined && (row.invoiceOnly !== true || mode !== "mixed")) ||
      (mode === "mirror" && lines.length) || ((mode === "invoice" || row.invoiceOnly) && (!lines.length || row.workbook))) return false;
  if (!lines.length) return true;
  if (lines.some((line) => !line || !validInvoice(line.number) || (notes && !notes.has(line.number)) ||
      !invoiceQuantity(line.expected) || (line.confirmed !== null && !invoiceQuantity(line.confirmed)) ||
      (line.unit !== undefined && (typeof line.unit !== "string" || line.unit.length > 40)) ||
      (line.pdf !== undefined && !validInvoicePdf(line.pdf))) ||
      new Set(lines.map((line) => line.number)).size !== lines.length) return false;
  const expected = invoiceSum(lines, "expected");
  const received = invoiceReceived(lines);
  return invoiceQuantity(expected) && (received === null || invoiceQuantity(received)) && row.confirmed === received &&
    ((mode !== "invoice" && !row.invoiceOnly) || row.requested === expected);
}
export function conferenceDocumentIssue(rows, notes) {
  const seen = new Set();
  const documents = new Map(), references = new Map(), manual = new Set();
  for (const row of rows) {
    const units = new Set();
    for (const line of row.invoiceLines ?? []) {
      seen.add(line.number);
      if (line.unit?.trim()) units.add(invoiceUnitKey(line.unit));
      if (line.pdf && invoiceSum(line.pdf.lines, "quantity") !== line.expected)
        return { message: `NF ${line.number}: o código ${row.code} está com quantidade diferente do PDF. Reimporte a nota ou confira o documento de origem.`, codes: [row.code] };
      if (line.pdf) {
        const { digest, itemCount, lineCount, lines } = line.pdf;
        const document = documents.get(line.number) ?? { digest, itemCount, lineCount, items: 0, lines: 0 };
        if (document.digest !== digest || document.itemCount !== itemCount || document.lineCount !== lineCount ||
            (references.has(digest) && references.get(digest) !== line.number))
          return { message: `Os arquivos vinculados à NF ${line.number} estão inconsistentes. Reimporte o documento.`, codes: [row.code] };
        document.items++;
        document.lines += lines.length;
        documents.set(line.number, document);
        references.set(digest, line.number);
      } else {
        manual.add(line.number);
      }
    }
    if (units.size > 1) return { message: `O código ${row.code} aparece nas notas com unidades diferentes. Confira a unidade nos documentos antes de fechar.`, codes: [row.code] };
  }
  for (const [note, document] of documents) {
    if (document.itemCount === undefined && document.lineCount === undefined) continue;
    if (document.items !== document.itemCount || document.lines !== document.lineCount || manual.has(note))
      return { message: `A checklist da NF ${note} está diferente do PDF completo. Remova e reimporte a nota.` };
  }
  const unlinked = notes.filter((note) => !seen.has(note));
  return unlinked.length ? { message: `Inclua os itens ou retire as NFs sem vínculo: ${unlinked.slice(0, 5).join(", ")}.` } : null;
}
export const receiptKey = (r) =>
  JSON.stringify([
    r.event || "principal",
    r.day,
    r.code,
    r.saldo,
    r.requested,
    r.confirmed,
    r.name,
    r.unit,
    r.location,
    r.segment,
    r.ofr,
    r.index,
    r.workbook ?? null,
    r.invoiceLines ?? [],
    r.invoiceOnly === true,
  ]);

// A receipt is a movement. An inventory count is an absolute balance as of its date.
export function planReceipts(items, history, incoming, at, { physicalOnly = false } = {}) {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(at));
  const originals = new Map(items.map((item) => [item.code, item]));
  const latest = new Map(history.map((row) => [receiptIdentity(row), row]));
  const changed = new Map(),
    receipts = [],
    audit = [];
  const seen = new Set();
  for (const row of incoming) {
    const id = receiptIdentity(row);
    if (seen.has(id)) throw Error("Código repetido na carga: " + row.code);
    seen.add(id);
    const previous = latest.get(id);
    if (previous && row.conference === true)
      throw Error("Item já registrado nesta data e manobra: " + row.code);
    if (previous && receiptKey(previous) === receiptKey(row)) continue;
    if (!Number.isFinite(row.confirmed) || row.confirmed < 0)
      throw Error("Confirmação ausente ou inválida: " + row.code);
    if (previous && !previous.credited && previous.confirmed !== row.confirmed)
      throw Error(
        "A revisão de " +
          row.code +
          " altera uma carga anterior ao controle de movimentos. Confira os saldos e registre o ajuste manual. Para esta revisão histórica, conserve o espelho como documento de conferência.",
      );
    const original = changed.get(row.code) || originals.get(row.code);
    const receipt = { ...row, loaded: at, credited: { s: null, f: null } };
    if (original) {
      const item = { ...original };
      const before = { s: item.s, f: item.f, sd: item.sd, fd: item.fd };
      const reasons = [];
      for (const [field, dateField, timeField, sourceField] of [
        ["s", "sd", "st", "source"],
        ["f", "fd", "ft", "fsource"],
      ]) {
        if (physicalOnly && field === "s") {
          receipt.credited.s = previous?.credited?.s ?? null;
          continue;
        }
        // Counts and explicit clears supersede movements on or before their reference date.
        const countField = field + "CountDay";
        const countDay =
          item[countField] ||
          (item[sourceField] === "Manual" ? item[dateField] : null);
        if (countDay) item[countField] = countDay;
        const clearDay =
          item[field] === null && item[timeField]
            ? new Intl.DateTimeFormat("en-CA", {
                timeZone: "America/Sao_Paulo",
                year: "numeric",
                month: "2-digit",
                day: "2-digit",
              }).format(new Date(item[timeField]))
            : null;
        // A newly checked delivery today can follow the opening system balance.
        const followsOpeningBalance = row.conference === true && !previous &&
          field === "s" && item[sourceField] === "Espelho" &&
          row.day === today && countDay === today;
        const followsPhysicalCount = physicalOnly && field === "f" &&
          row.conference === true && row.afterPhysicalCount === true &&
          !previous && row.day === today && countDay === today;
        if (
          (countDay && row.day <= countDay && !followsOpeningBalance && !followsPhysicalCount) ||
          (clearDay && row.day <= clearDay)
        ) {
          reasons.push(field + ": contagem/limpeza posterior");
          continue;
        }
        if (previous && previous.credited?.[field] == null) {
          reasons.push(field + ": carga histórica sem contribuição calculável");
          continue;
        }
        const oldContribution = previous ? previous.credited[field] : 0;
        const difference = row.confirmed - oldContribution;
        receipt.credited[field] = row.confirmed;
        if (!difference) continue;
        const value = (item[field] ?? 0) + difference;
        if (
          !Number.isFinite(value) ||
          value < 0 ||
          value > Number.MAX_SAFE_INTEGER
        )
          throw Error(
            "Movimento resulta em saldo inválido no material " +
              row.code +
              ". Confira a revisão e o saldo.",
          );
        item[field] = value;
        item[dateField] =
          item[dateField] && item[dateField] > row.day
            ? item[dateField]
            : row.day;
        item[timeField] = at;
        item[sourceField] = "Espelho";
      }
      changed.set(item.code, item);
      audit.push({
        at,
        action: previous ? "Revisão de recebimento" : "Entrada de recebimento",
        code: row.code,
        detail: JSON.stringify({
          antes: before,
          depois: { s: item.s, f: item.f, sd: item.sd, fd: item.fd },
          recebido: row.confirmed,
          aplicado: receipt.credited,
          motivos: reasons,
          aposContagemFisica: row.afterPhysicalCount === true,
          arquivo: row.file,
          ...(row.receivingMode ? { origem: row.receivingMode, notas: (row.invoiceLines ?? []).map((line) => line.number) } : {}),
        }),
      });
    }
    receipts.push(receipt);
    latest.set(id, receipt);
  }
  return { changed, receipts, audit };
}
