export const substituteKinds = Object.freeze({
  official: "Substituto oficial",
  mapped: "Substituto mapeado",
  reverse: "Referência inversa · validar",
  family: "Similar da família · validar",
});

const isCode = (code) => typeof code === "string" && /^\d+$/.test(code) && Number(code) > 0;
const values = (item, key) => Array.isArray(item[key]) ? item[key] : [];
const familyKey = (item) => item?.group === "RELATÓRIO SLO" ? "" : item?.family;
export const stockPresentation = (item) => item?.segment || (item?.group === "RELATÓRIO SLO" ? item.family : "") || "";

export function indexStockSubstitutes(items) {
  const byCode = new Map(items.map((item) => [item.code, item]));
  const reverse = new Map();
  const families = new Map();
  for (const item of items) {
    if (!isCode(item.code)) continue;
    const family = familyKey(item);
    if (family) {
      const members = families.get(family) ?? [];
      members.push(item.code);
      families.set(family, members);
    }
    for (const code of [...new Set([...values(item, "subs"), ...values(item, "extra")])]) {
      if (!isCode(code) || code === item.code) continue;
      const related = reverse.get(code) ?? [];
      related.push(item.code);
      reverse.set(code, related);
    }
  }
  const cache = new Map();
  return (code) => {
    if (cache.has(code)) return cache.get(code);
    const primary = byCode.get(code);
    const relations = new Map();
    for (const [kind, codes] of [["official", values(primary ?? {}, "subs")], ["mapped", values(primary ?? {}, "extra")],
      ["reverse", reverse.get(code) ?? []], ["family", [...values(primary ?? {}, "members"), ...(families.get(familyKey(primary)) ?? [])]]]) {
      for (const candidate of codes) {
        if (isCode(candidate) && candidate !== code && !relations.has(candidate)) relations.set(candidate, kind);
      }
    }
    const entries = [...relations].map(([code, kind]) => {
      const item = byCode.get(code);
      const system = Number.isFinite(item?.s) ? item.s : null;
      const physical = Number.isFinite(item?.f) && !(item.f === 0 && item.fsource === null) ? item.f : null;
      return { code, kind, item, system, physical };
    });
    const official = entries.filter((entry) => entry.kind === "official" && entry.system > 0).length;
    const other = entries.filter((entry) => entry.kind !== "official" && entry.system > 0).length;
    const unknown = entries.filter((entry) => entry.system === null).length;
    const result = { entries, official, other, unknown };
    cache.set(code, result);
    return result;
  };
}

export function substituteRisk({ official, other, unknown }) {
  return official ? "Possível bloqueio no CD" : other ? "Saldo em similar ou mapeado · validar com o CD" :
    unknown ? "Saldo sistêmico de substituto a confirmar" : "";
}
export function resupplyStatus(item, related, listedBalance) {
  if (!Number.isFinite(item?.s)) return "unknown";
  if (Number.isFinite(listedBalance) && (listedBalance === 0) !== (item.s === 0)) return "mismatch";
  if (item.s !== 0) return "stock";
  if (Number.isFinite(item.f) && item.f > 0) return "physical";
  if (related.official) return "cd";
  if (related.entries.some((entry) => entry.system > 0 || entry.physical > 0)) return "similar";
  if (related.unknown) return "unknown-related";
  if (!related.entries.length) return "unmapped";
  return "zero";
}
const balanceNumber = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 6 });
const recordedTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium", timeZone: "America/Sao_Paulo" });
export function formatSubstituteBalance(value, date, timestamp, source) {
  if (value === null) return "Sem registro";
  const at = Date.parse(timestamp);
  return [balanceNumber.format(value), date ? "ref. " + date.split("-").reverse().join("/") : "sem data de referência",
    Number.isFinite(at) ? "registro " + recordedTime.format(at) : "sem horário", source].filter(Boolean).join(" · ");
}
