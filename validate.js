import { readFileSync } from "node:fs";
import { validAttentionSources, validConferenceNotes, validReceiptInvoices } from "./public/receipt-rules.js";
const seed = JSON.parse(
  readFileSync(new URL("./private/initial.json", import.meta.url)),
);
// The historical catalog stays mandatory; the SLO catalog may be absent in
// older backups, but cannot be partially removed or altered.
const sloCatalog = JSON.parse(
  readFileSync(new URL("./private/slo-catalog.json", import.meta.url)),
);
export const officialSloCatalog = sloCatalog;
const number = Number.isFinite;
const zoned = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
let lastSecond = -1,
  cachedDate;
function todayInSP() {
  const sec = Math.floor(Date.now() / 1000);
  if (sec !== lastSecond) {
    lastSecond = sec;
    cachedDate = zoned.format(new Date());
  }
  return cachedDate;
}
const day = todayInSP;
export function validCalendarDate(d) {
  return typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) &&
    Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
}
function validConferenceHandoff(value) {
  return value && [value.from, value.to].every((name) => typeof name === "string" && name.length > 0 && name.length <= 201) &&
    typeof value.at === "string" && Number.isFinite(Date.parse(value.at));
}
function validDay(d) {
  return validCalendarDate(d) && d <= day();
}
export function validBackup(v, pdfCatalog = []) {
  try {
    const q = (n) =>
        n === null || (number(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER),
      text = (n) => typeof n === "string",
      ts = (n) => n === null || (text(n) && Number.isFinite(Date.parse(n))),
      dt = (n) => n === null || validDay(n),
      immutable = [
        "p12",
        "name",
        "segment",
        "group",
        "family",
        "subs",
        "extra",
        "members",
        "cd30",
        "hist",
        "factor",
      ],
      orig = new Map([...pdfCatalog, ...seed.items, ...sloCatalog].map((x) => [x.code, x])),
      codes = new Set((Array.isArray(v?.items) ? v.items : []).map((x) => x.code));
    return (
      v?.version === 1 &&
      Array.isArray(v.items) &&
      codes.size === v.items.length &&
      (v.attention === undefined ||
        (Array.isArray(v.attention) && new Set(v.attention.map((entry) => entry.code)).size === v.attention.length &&
          v.attention.every((entry) => codes.has(entry.code) && text(entry.note) &&
            entry.note.length <= 240 && typeof entry.done === "boolean" && entry.at !== null && ts(entry.at) &&
            (entry.version === undefined || (Number.isSafeInteger(entry.version) && entry.version > 0)) &&
            (entry.updatedAt === undefined || (entry.updatedAt !== null && ts(entry.updatedAt))) &&
            (entry.due === undefined || entry.due === null || validCalendarDate(entry.due)) &&
            (entry.assignee === undefined || entry.assignee === null || (text(entry.assignee.id) && entry.assignee.id.length <= 36 &&
              text(entry.assignee.name) && entry.assignee.name.length <= 201)) &&
            (entry.sources === undefined || validAttentionSources(entry.sources))))) &&
      seed.items.every((x) => codes.has(x.code)) &&
      (sloCatalog.every((x) => codes.has(x.code)) || sloCatalog.every((x) => !codes.has(x.code))) &&
      v.items.every((x) => {
        let a = orig.get(x.code);
        return (
          a &&
          immutable.every(
            (k) => JSON.stringify(x[k]) === JSON.stringify(a[k]),
          ) &&
          ["s", "f", "manual"].every((k) => q(x[k])) &&
          dt(x.sd) &&
          dt(x.fd) &&
          ["sCountDay", "fCountDay"].every(
            (k) => x[k] === undefined || dt(x[k]),
          ) &&
          (x.s === null ? x.sd === null : !!x.sd) &&
          (x.f === null ? x.fd === null : !!x.fd) &&
          ts(x.st) &&
          ts(x.ft) &&
          [null, "Manual", "Espelho", "Movimento"].includes(x.source) &&
          (!Object.hasOwn(x, "fsource") ||
            ([null, "Manual", "Espelho", "Movimento"].includes(x.fsource) &&
              (x.fsource !== "Espelho" || number(x.f)))) &&
          ["Auto", "Sim", "Não"].includes(x.monitor)
        );
      }) &&
      Array.isArray(v.receipts) &&
      v.receipts.every(
        (r) =>
          r &&
          validDay(r.day) &&
          /^\d+$/.test(r.code) &&
          [
            "code",
            "name",
            "segment",
            "location",
            "unit",
            "ofr",
            "index",
            "file",
          ].every((k) => text(r[k])) &&
          ["saldo", "requested", "confirmed"].every((k) => q(r[k])) &&
          ts(r.loaded) &&
          (r.conference === undefined || r.conference === true) &&
          (r.receivingMode === undefined || (r.conference === true && validReceiptInvoices(r, r.receivingMode))) &&
          (r.invoiceLines === undefined || (r.receivingMode !== undefined && Array.isArray(r.invoiceLines))) &&
          (r.invoiceOnly === undefined || r.receivingMode === "mixed") &&
          (r.conferenceNotes === undefined || (r.receivingMode !== undefined && validConferenceNotes(r.conferenceNotes))) &&
          (r.conferenceHandoff === undefined || (r.conference && validConferenceHandoff(r.conferenceHandoff))) &&
          (r.workbook === undefined || (r.conference === true && typeof r.workbook === "string" && /^[a-f0-9]{64}$/.test(r.workbook))) &&
          (r.afterPhysicalCount === undefined ||
            (r.afterPhysicalCount === true && r.conference === true)) &&
          (r.event === undefined ||
            (typeof r.event === "string" &&
              /^[A-Za-z0-9_-]{1,40}$/.test(r.event))) &&
          (!r.credited || ["s", "f"].every((k) => q(r.credited[k]))),
      ) &&
      Array.isArray(v.audit) &&
      v.audit.every(
        (a) =>
          a &&
          ts(a.at) &&
          a.at !== null &&
          ["action", "code", "detail"].every((k) => text(a[k])),
      ) &&
      Array.isArray(v.batches) &&
      v.batches.every(
        (b) =>
          b &&
          validDay(b.day) &&
          text(b.file) &&
          Number.isInteger(b.count) &&
          b.count > 0 &&
          ts(b.loaded),
      ) &&
      v.settings &&
      number(v.settings.weeks) &&
      v.settings.weeks >= 0.1 &&
      v.settings.weeks <= 52 &&
      Number.isInteger(v.settings.days) &&
      v.settings.days >= 1 &&
      v.settings.days <= 365 &&
      ["recent", "system", "physical"].includes(v.settings.base) &&
      typeof v.settings.confirmed === "boolean"
    );
  } catch {
    return false;
  }
}
