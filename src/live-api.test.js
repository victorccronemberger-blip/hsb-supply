import test from "node:test";
import assert from "node:assert/strict";
globalThis.location = { hostname: "127.0.0.1", origin: "http://localhost" };
const { materialRows, chartData, today } = await import("./live-api.js");
const item = {
  code: "1",
  name: "Material",
  s: 100,
  f: 90,
  sd: today(),
  fd: today(),
  st: null,
  ft: null,
  manual: 10,
  cd30: null,
  monitor: "Sim",
  subs: [],
  fsource: "Espelho",
};
test("classificação usa a base escolhida e mantém saldo ausente diferente de zero", () => {
  const state = {
    settings: { base: "system", weeks: 2, days: 4 },
    items: [item, { ...item, code: "2", s: null, sd: null }],
  };
  const rows = materialRows(state);
  assert.equal(rows[0].critical, false);
  assert.equal(rows[1].system, null);
  assert.equal(rows[1].critical, false);
  assert.equal(rows[1].validation, true);
  state.settings.base = "physical";
  state.items[1].f = 0;
  assert.equal(materialRows(state)[1].critical, true);
});
test("físico zerado sem conferência não gera divergência nem base física válida", () => {
  const state = { settings: { base: "recent", weeks: 2, days: 4 }, items: [{ ...item, f: 0, fsource: null }] };
  let row = materialRows(state)[0];
  assert.equal(row.physicalUncounted, true);
  assert.equal(row.status, "A conferir");
  assert.equal(row.critical, false);
  state.settings.base = "physical";
  row = materialRows(state)[0];
  assert.equal(row.critical, false);
  assert.equal(row.decisionDate, null);
});
test("gráfico usa recebimentos consolidados e registros reais; não inclui dados da demonstração", () => {
  const state = {
    receipts: [
      { code: "1", day: today(), confirmed: 100 },
      { code: "1", day: today(), confirmed: 150 },
    ],
    audit: [
      { action: "Contagem física", at: new Date().toISOString() },
      { action: "Entrada manual", at: new Date().toISOString() },
    ],
  };
  const graph = chartData(state, "Semana");
  assert.deepEqual(graph.series[0], [0, 0, 0, 0, 0, 0, 2]);
  assert.deepEqual(graph.series[1], [0, 0, 0, 0, 0, 0, 1]);
  assert.equal(
    graph.labels.at(-1),
    today().slice(8) + "/" + today().slice(5, 7),
  );
});
