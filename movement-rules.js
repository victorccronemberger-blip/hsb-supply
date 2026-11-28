export const saoPauloDay = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

const actions = {
  entry: "Entrada manual",
  "physical-count": "Contagem física",
  "system-count": "Conferência sistêmica",
  withdrawal: "Retirada física",
  "system-debit": "Baixa sistêmica",
};
export function applyMovement(state, operation, at) {
  const { code, amount, day, mode } = operation;
  if (
    !actions[mode] ||
    typeof code !== "string" ||
    !Number.isFinite(amount) ||
    amount < 0 ||
    amount > Number.MAX_SAFE_INTEGER
  )
    throw Error("Material, movimento ou quantidade inválidos.");
  if (!mode.endsWith("count") && amount === 0)
    throw Error("Informe uma quantidade maior que zero.");
  if (
    typeof day !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !Number.isFinite(Date.parse(day)) ||
    new Date(day).toISOString().slice(0, 10) !== day ||
    day > saoPauloDay()
  )
    throw Error("Data de referência inválida.");
  const item = state.items.find((row) => row.code === code);
  if (!item) throw Error("Código ausente no cadastro oficial.");
  const before = { ...item };
  const affected =
    mode === "entry"
      ? ["s", "f"]
      : ["physical-count", "withdrawal"].includes(mode)
        ? ["f"]
        : ["s"];
  const next = { ...item };
  for (const field of affected) {
    const date = field === "s" ? "sd" : "fd",
      timestamp = field === "s" ? "st" : "ft",
      source = field === "s" ? "source" : "fsource";
    if (item[date] && day < item[date])
      throw Error(
        "A referência é anterior ao saldo atual. Confira a data antes de registrar.",
      );
    let value;
    if (mode.endsWith("count")) value = amount;
    else if (mode === "entry") value = (item[field] ?? 0) + amount;
    else {
      if (item[field] === null)
        throw Error(
          "Registre uma conferência antes de retirar de um saldo desconhecido.",
        );
      value = item[field] - amount;
    }
    if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER)
      throw Error("O movimento produziria um saldo inválido.");
    next[field] = value;
    next[date] = day;
    next[timestamp] = at;
    next[source] = mode.endsWith("count") ? "Manual" : "Movimento";
    if (mode.endsWith("count")) next[field + "CountDay"] = day;
    else if (item[source] === "Manual" && !next[field + "CountDay"])
      next[field + "CountDay"] = item[date];
  }
  Object.assign(item, next);
  state.audit.push({
    at,
    code,
    action: actions[mode],
    detail: JSON.stringify({
      operationId: operation.id,
      modo: mode,
      quantidade: amount,
      referencia: day,
      antes: {
        s: before.s,
        f: before.f,
        sd: before.sd,
        fd: before.fd,
        st: before.st,
        ft: before.ft,
      },
      depois: {
        s: item.s,
        f: item.f,
        sd: item.sd,
        fd: item.fd,
        st: item.st,
        ft: item.ft,
      },
    }),
  });
  return state;
}
