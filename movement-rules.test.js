import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyMovement, saoPauloDay } from "./movement-rules.js";
import { validBackup } from "./validate.js";
const seed = JSON.parse(
  readFileSync(new URL("./private/initial.json", import.meta.url)),
);
const at = "2026-11-28T12:00:00.000Z";
const fresh = () => structuredClone(seed);
function move(
  state,
  mode,
  amount,
  day = saoPauloDay(),
  code = state.items[0].code,
) {
  return applyMovement(
    state,
    { id: crypto.randomUUID(), code, mode, amount, day },
    at,
  );
}
test("entradas acumulam 100 + 50 somente no físico, com timestamp do servidor", () => {
  const s = fresh(),
    x = s.items[0];
  x.s = 100;
  x.sd = saoPauloDay();
  x.f = 100;
  move(s, "entry", 50);
  assert.equal(x.s, 100);
  assert.equal(x.f, 150);
  assert.equal(x.st, seed.items[0].st);
  assert.equal(x.ft, at);
  assert.equal(s.audit.at(-1).at, at);
  assert.ok(validBackup(s));
});
test("retirada física e baixa sistêmica preservam saldos independentes", () => {
  const s = fresh(),
    x = s.items[0];
  x.s = 100;
  x.f = 80;
  move(s, "withdrawal", 10);
  assert.equal(x.s, 100);
  assert.equal(x.f, 70);
  move(s, "system-debit", 20);
  assert.equal(x.s, 80);
  assert.equal(x.f, 70);
});
test("contagem é absoluta, aceita zero e mantém barreira para espelhos antigos", () => {
  const s = fresh(),
    x = s.items[0];
  x.s = 100;
  x.sd = saoPauloDay();
  x.f = 100;
  move(s, "physical-count", 0);
  assert.equal(x.f, 0);
  assert.equal(x.s, 100);
  assert.equal(x.fCountDay, saoPauloDay());
  move(s, "entry", 50);
  assert.equal(x.f, 50);
  assert.equal(x.s, 100);
  assert.equal(x.fCountDay, saoPauloDay());
  assert.ok(validBackup(s));
});
test("recusa quantidade negativa, zero em movimento, retirada desconhecida e saldo negativo", () => {
  for (const [mode, amount] of [
    ["entry", -1],
    ["entry", 0],
    ["withdrawal", 1],
  ]) {
    const s = fresh(),
      x = s.items[0];
    x.f = null;
    const original = structuredClone(s);
    assert.throws(() => move(s, mode, amount));
    assert.deepEqual(s, original);
  }
  const s = fresh();
  s.items[0].f = 5;
  assert.throws(() => move(s, "withdrawal", 6));
});
test("falha no saldo físico não altera o estoque nem grava auditoria", () => {
  const s = fresh(),
    x = s.items[0];
  x.s = 100;
  x.f = Number.MAX_SAFE_INTEGER;
  const before = structuredClone(s);
  assert.throws(() => move(s, "entry", 1));
  assert.deepEqual(s, before);
});
test("recusa datas anteriores, impossíveis e futuras", () => {
  const s = fresh();
  s.items[0].fd = saoPauloDay();
  for (const day of ["2000-01-01", "2026-02-30", "2099-01-01"])
    assert.throws(() => move(s, "entry", 1, day));
});
