import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { formatSubstituteBalance, indexStockSubstitutes, resupplyStatus, substituteRisk } from "./public/stock-substitutes.js";

test("vínculos declarados têm precedência e referências inversas e familiares continuam identificadas", () => {
  const result = indexStockSubstitutes([
    { code: "10", family: "F", subs: ["20", "20", "10", "0"], extra: ["30", "20"], members: ["10", "20", "40", "99"] },
    { code: "20", family: "F", s: 12.125, f: 0, fsource: "Manual" },
    { code: "30", extra: ["60"], s: 0, f: 4, fsource: "Manual" },
    { code: "40", s: 0, f: 0, fsource: null },
    { code: "50", subs: ["10"], s: 11 },
    { code: "60", s: 90 },
    { code: "70", family: "F" },
  ])("10");
  assert.deepEqual(result.entries.map(({ code, kind }) => [code, kind]), [
    ["20", "official"], ["30", "mapped"], ["50", "reverse"], ["40", "family"], ["99", "family"], ["70", "family"],
  ]);
  assert.deepEqual(result.entries.slice(0, 5).map(({ system, physical }) => [system, physical]),
    [[12.125, 0], [0, 4], [11, null], [0, null], [null, null]]);
  assert.equal(result.official, 1);
  assert.equal(result.other, 1);
  assert.equal(substituteRisk(result), "Possível bloqueio no CD");
});

test("o físico positivo não sinaliza bloqueio sistêmico e saldo ausente permanece desconhecido", () => {
  const resolve = indexStockSubstitutes([
    { code: "10", subs: ["20"] },
    { code: "11", extra: ["30"] },
    { code: "12", subs: ["40"] },
    { code: "20", s: 0, f: 12 },
    { code: "30", s: 1 },
    { code: "40", s: null, f: 7 },
  ]);
  assert.equal(substituteRisk(resolve("10")), "");
  assert.equal(substituteRisk(resolve("11")), "Saldo em similar ou mapeado · validar com o CD");
  assert.equal(substituteRisk(resolve("12")), "Saldo sistêmico de substituto a confirmar");
});

test("apresenta a data de referência e o horário do registro no fuso da operação", () => {
  assert.match(formatSubstituteBalance(0, "2026-12-03", "2026-12-04T03:05:06.000Z", "Manual"),
    /^0 · ref\. 03\/12\/2026 · registro 04\/12\/2026.*00:05:06 · Manual$/);
  assert.equal(formatSubstituteBalance(null), "Sem registro");
});

test("uma unidade de medida gravada por importações antigas não vira vínculo de substituição", () => {
  const resolve = indexStockSubstitutes([
    { code: "10", group: "RELATÓRIO SLO", family: "Frasco", s: 1, f: 0 },
    { code: "20", group: "RELATÓRIO SLO", family: "Frasco", s: 80, f: 50 },
    { code: "30", subs: ["10"] },
  ]);
  assert.deepEqual(resolve("10").entries.map(({ code }) => code), ["30"]);
  assert.deepEqual(resolve("20").entries, []);
  assert.equal(resolve("30").official, 1);
});

test("ressuprimento separa saldos desconhecidos, físico disponível e possível bloqueio no CD", () => {
  const none = { entries: [], official: 0, unknown: 0 };
  assert.equal(resupplyStatus({ s: null }, none), "unknown");
  assert.equal(resupplyStatus({ s: 4, f: 0 }, none), "stock");
  assert.equal(resupplyStatus({ s: 0, f: 4 }, none), "physical");
  assert.equal(resupplyStatus({ s: 0, f: 0 }, { ...none, official: 1 }), "cd");
  assert.equal(resupplyStatus({ s: 0, f: 0 }, { ...none, entries: [{ system: 0, physical: 6 }] }), "similar");
  assert.equal(resupplyStatus({ s: 0, f: 0 }, { ...none, entries: [{ system: null }], unknown: 1 }), "unknown-related");
  assert.equal(resupplyStatus({ s: 0, f: 0 }, none), "unmapped");
});

test("todos os vínculos do cadastro original aparecem uma vez por código", () => {
  const { items } = JSON.parse(readFileSync(new URL("./private/initial.json", import.meta.url)));
  const resolve = indexStockSubstitutes(items);
  for (const item of items) {
    const related = resolve(item.code).entries;
    const codes = new Set(related.map(({ code }) => code));
    assert.equal(codes.size, related.length);
    assert.equal(codes.has(item.code), false);
    for (const code of [...item.subs, ...item.extra, ...item.members]) {
      if (code !== item.code) assert.ok(codes.has(code), `Vínculo ausente: ${item.code} → ${code}`);
    }
  }
});
