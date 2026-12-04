import { test } from "node:test";
import assert from "node:assert/strict";
import {
  hasReceiptShortfall, invoiceReceived, latestReceipts, planReceipts, receiptKey, stocktakeClosingDifference,
  validAttentionSources, validConferenceNotes, validReceiptInvoices, reconcileConference, conferenceDocumentIssue,
} from "./public/receipt-rules.js";

const at = "2026-11-28T12:00:00.000Z";
const item = () => ({
  code: "31",
  s: 100,
  f: 80,
  sd: "2026-11-23",
  fd: "2026-11-23",
  source: "Espelho",
  fsource: "Espelho",
});
const receipt = (confirmed, day = "2026-11-26") => ({
  code: "31",
  day,
  confirmed,
  saldo: 999,
  file: "fixture.xlsx",
  name: "Material",
  requested: 100,
});
test("quantidades de notas são verificadas por material e preservam a origem", () => {
  const invoiceLines = [{ number: "000123", expected: 0.1, confirmed: 0.1 }, { number: "000124 / S2", expected: 0.2, confirmed: 0.2 }];
  const refs = ["000123", "000124 / S2"];
  const row = { ...receipt(0.3), requested: 0.3, invoiceLines };
  assert.equal(invoiceReceived(invoiceLines), 0.3);
  assert.equal(validConferenceNotes(refs), true);
  assert.equal(validConferenceNotes([...refs, "000123"]), false);
  assert.equal(validReceiptInvoices(row, "invoice", new Set(refs)), true);
  assert.equal(validReceiptInvoices({ ...row, confirmed: 0.2 }, "invoice", new Set(refs)), false);
  assert.equal(validReceiptInvoices(row, "invoice", new Set(refs.slice(0, 1))), false);
  assert.equal(validReceiptInvoices({ ...row, requested: 0.5 }, "mixed", new Set(refs)), true);
  assert.equal(validReceiptInvoices({ ...row, requested: 0.5, invoiceOnly: true }, "mixed", new Set(refs)), false);
  assert.equal(validReceiptInvoices({ ...row, invoiceOnly: true }, "mixed", new Set(refs)), true);
  assert.equal(validReceiptInvoices(row, "mirror", new Set(refs)), false);
  assert.notEqual(receiptKey(row), receiptKey({ ...row, invoiceLines: [{ ...invoiceLines[0], number: refs[1] }] }));
});
test("acompanhamento considera a última conferência e faltas individuais por nota", () => {
  const corrected = receipt(100);
  const partialInvoice = {
    ...receipt(100), event: "segunda",
    invoiceLines: [{ expected: 20, confirmed: 15 }, { expected: 80, confirmed: 85 }],
  };
  assert.deepEqual(latestReceipts([receipt(0), corrected, partialInvoice]).filter(hasReceiptShortfall), [partialInvoice]);
  assert.equal(hasReceiptShortfall(receipt(null)), false);
});
test("conciliação preserva estorno por NF, sobra e falta sem vínculo fiscal", () => {
  const lines = [{ number: "000123", unit: "UN", expected: 0.3, confirmed: 0.1,
    pdf: { control: "40", issuedAt: at, lines: [{ page: 1, quantity: 0.1 }, { page: 2, quantity: 0.2 }] } },
  { number: "000124", unit: "unidade", expected: 0.1, confirmed: 0.3 }];
  const mixed = { ...receipt(0.4), requested: 0.4, receivingMode: "mixed", invoiceLines: lines };
  const mirror = { ...receipt(0), code: "42", requested: 6, receivingMode: "mixed" };
  const discussed = reconcileConference([mixed, mirror], ["000123", "000124", "000125"]);
  assert.equal(discussed.shortages.length, 1);
  assert.equal(discussed.shortages[0].note, "000123");
  assert.equal(discussed.shortages[0].quantity, 0.2);
  assert.deepEqual(discussed.shortages[0].pages, [1, 2]);
  assert.equal(discussed.overages[0].quantity, 0.2);
  assert.deepEqual(discussed.mirror.map(({ code, difference }) => [code, difference]), [["42", 6]]);
  assert.deepEqual(discussed.unlinkedNotes, ["000125"]);
  assert.equal(conferenceDocumentIssue([mixed], ["000123", "000124"]), null);
  assert.match(conferenceDocumentIssue([mixed], ["000123", "000125"]).message, /000125/);
  const altered = { ...mixed, invoiceLines: [{ ...lines[0], expected: 2 }, lines[1]] };
  assert.match(conferenceDocumentIssue([altered], ["000123", "000124"]).message, /diferente do PDF/);
  const wrongUnit = { ...mixed, invoiceLines: [lines[0], { ...lines[1], unit: "CX" }] };
  assert.match(conferenceDocumentIssue([wrongUnit], ["000123", "000124"]).message, /unidades diferentes/);
});
test("origem do acompanhamento é única e usa o saldo no fechamento do inventário", () => {
  const source = { kind: "receipt", day: "2026-11-26", event: "principal", loaded: at };
  const inventory = { kind: "stocktake", id: "4724e777-7869-4748-91ec-0d220d1a3415" };
  assert.equal(validAttentionSources([source, inventory]), true);
  assert.equal(validAttentionSources([source, { ...source }]), false);
  assert.equal(validAttentionSources([{ ...source, loaded: "amanhã" }]), false);
  assert.equal(stocktakeClosingDifference({ qty: 0.3, systemAtClose: 0.1 + 0.2 }), 0);
  assert.equal(stocktakeClosingDifference({ qty: 4, systemAtClose: 6 }), -2);
  assert.equal(stocktakeClosingDifference({ qty: 4, systemAtClose: null }), null);
});
test("duas manobras no mesmo dia são entradas independentes", () => {
  const state = { items: [item()], receipts: [] };
  apply(state, [receipt(50)]);
  apply(state, [{ ...receipt(20), event: "segunda" }]);
  assert.equal(state.items[0].s, 170);
  apply(state, [{ ...receipt(20), event: "segunda" }]);
  assert.equal(state.items[0].s, 170);
  apply(state, [{ ...receipt(30), event: "segunda" }]);
  assert.equal(state.items[0].s, 180);
});
function apply(state, rows) {
  const plan = planReceipts(state.items, state.receipts, rows, at);
  state.items = state.items.map((x) => plan.changed.get(x.code) || x);
  state.receipts.push(...plan.receipts);
  return plan;
}
test("recebimento soma e mantém a divergência física", () => {
  const state = { items: [item()], receipts: [] };
  apply(state, [receipt(50)]);
  assert.equal(state.items[0].s, 150);
  assert.equal(state.items[0].f, 130);
  assert.equal(state.items[0].st, at);
});
test("reimportação, revisão, revisão parcial para zero e reversão", () => {
  const state = { items: [item()], receipts: [] };
  apply(state, [receipt(50)]);
  assert.equal(apply(state, [receipt(50)]).receipts.length, 0);
  apply(state, [receipt(60)]);
  assert.equal(state.items[0].s, 160);
  apply(state, [receipt(0)]);
  assert.equal(state.items[0].s, 100);
  apply(state, [receipt(50)]);
  assert.equal(state.items[0].s, 150);
});
test("arquivo antigo inédito soma sem recuar a referência", () => {
  const state = { items: [item()], receipts: [] };
  apply(state, [receipt(50, "2026-11-27")]);
  apply(state, [receipt(20, "2026-11-25")]);
  assert.equal(state.items[0].s, 170);
  assert.equal(state.items[0].sd, "2026-11-27");
});
test("contagem posterior protege só o campo contado inclusive após novas entradas", () => {
  const x = { ...item(), f: 90, fd: "2026-11-26", fsource: "Manual" };
  const state = { items: [x], receipts: [] };
  apply(state, [receipt(50, "2026-11-27")]);
  assert.equal(state.items[0].f, 140);
  apply(state, [receipt(20, "2026-11-25")]);
  assert.equal(state.items[0].f, 140);
  assert.equal(state.items[0].s, 170);
  assert.equal(state.items[0].fCountDay, "2026-11-26");
});
test("zero registra evento e confirmação ausente rejeita", () => {
  const state = { items: [item()], receipts: [] };
  apply(state, [receipt(0)]);
  assert.equal(state.items[0].st, undefined);
  assert.throws(() => apply(state, [receipt(null, "2026-11-27")]));
});
test("conferência do dia somente soma ao físico após confirmação da ordem", () => {
  const date = "2026-11-28";
  const stamp = date + "T15:00:00Z";
  const material = { ...item(), f: 100, fd: date, fsource: "Manual" };
  const arrival = { ...receipt(50, date), conference: true };
  const plan = (row) => planReceipts([material], [], [row], stamp, { physicalOnly: true });
  assert.equal(plan(arrival).receipts[0].credited.f, null);
  const result = plan({ ...arrival, afterPhysicalCount: true });
  assert.equal(result.changed.get(material.code).f, 150);
  assert.equal(result.changed.get(material.code).s, material.s);
  assert.equal(result.changed.get(material.code).ft, stamp);
  assert.equal(plan({ ...arrival, day: "2026-11-27", afterPhysicalCount: true }).receipts[0].credited.f, null);
  assert.equal(plan({ ...arrival, confirmed: 0 }).changed.get(material.code).f, 100);
});
test("falha na segunda linha deixa o lote inteiro intacto", () => {
  const state = {
    items: [item(), { ...item(), code: "32", s: Number.MAX_SAFE_INTEGER }],
    receipts: [],
  };
  const original = structuredClone(state);
  assert.throws(() =>
    apply(state, [receipt(50), { ...receipt(1), code: "32" }]),
  );
  assert.deepEqual(state, original);
});
test("revisão que produziria saldo negativo rejeita sem perda de dados", () => {
  const state = { items: [item()], receipts: [] };
  apply(state, [receipt(50)]);
  state.items[0].s = 5;
  const before = structuredClone(state);
  assert.throws(() => apply(state, [receipt(0)]));
  assert.deepEqual(state, before);
});
test("revisão histórica sem contribuição conhecida exige conferência", () => {
  assert.throws(() => planReceipts([item()], [receipt(50)], [receipt(60)], at));
});
test("código desconhecido conserva recebimento e duplicado no arquivo rejeita", () => {
  const state = { items: [item()], receipts: [] };
  apply(state, [{ ...receipt(50), code: "999" }]);
  assert.equal(state.items[0].s, 100);
  assert.equal(state.receipts.length, 1);
  assert.throws(() => apply(state, [receipt(20), receipt(30)]));
});
