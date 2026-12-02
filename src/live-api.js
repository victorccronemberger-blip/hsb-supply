export const liveOrigin = ["cyara.com.br", "www.cyara.com.br"].includes(
  location.hostname,
)
  ? "https://api.cyara.com.br"
  : location.origin;
export const today = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
export const displayTime = (at) =>
  at
    ? new Date(at).toLocaleString("pt-BR", {
        timeZone: "America/Sao_Paulo",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "Sem horário registrado";
export async function api(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  let response;
  try {
    response = await fetch(liveOrigin + path, {
      ...options,
      credentials: "include",
      cache: "no-store",
      signal: options.signal ?? controller.signal,
    });
  } catch {
    throw Error(
      "Não foi possível conectar ao servidor. Verifique sua conexão.",
    );
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 401) {
    if (!["/login", "/admin/login"].includes(path))
      window.dispatchEvent(new Event("cyara:session-expired"));
    const error = Error(
      ["/login", "/admin/login"].includes(path)
        ? "Confira a senha e tente novamente."
        : "Entre para acessar seu estoque.",
    );
    error.status = 401;
    throw error;
  }
  if (!response.ok) {
    const message = await response.json().catch(() => ({}));
    const error = Error(
      message.message || "Não foi possível confirmar a operação.",
    );
    error.status = response.status;
    error.fields = message.fields;
    throw error;
  }
  return response;
}
export async function loadState() {
  const account = await (await api("/api/me")).json();
  if (
    account.user?.mustChangePassword ||
    (!account.bootstrap && !account.permissions?.["inventory.read"])
  )
    return {
      account,
      state: {
        items: [],
        audit: [],
        receipts: [],
        batches: [],
        settings: { confirmed: true, base: "recent", weeks: 2, days: 4 },
      },
      revision: 0,
      updatedAt: null,
    };
  const response = await api("/api/state");
  return {
    account,
    state: await response.json(),
    revision: Number(response.headers.get("X-HSB-Revision")),
    updatedAt: response.headers.get("X-HSB-Updated-At"),
  };
}
export function materialRows(snapshot) {
  const settings = snapshot.settings,
    day = today();
  const age = (date) =>
    date
      ? Math.max(0, Math.floor((Date.parse(day) - Date.parse(date)) / 86400000))
      : null;
  return snapshot.items.map((x) => {
    const weekly = Number.isFinite(x.manual)
      ? x.manual
      : Number.isFinite(x.cd30)
        ? x.cd30 * 7
        : null;
    const monitored =
      x.monitor === "Sim" || (x.monitor === "Auto" && weekly > 0);
    const physicalUncounted = x.fsource === null && x.f === 0;
    const usePhysical =
      settings.base === "physical" ||
      (settings.base === "recent" &&
        !physicalUncounted &&
        Number.isFinite(x.f) &&
        (!Number.isFinite(x.s) ||
          (x.fd &&
            (!x.sd ||
              x.fd > x.sd ||
              (x.fd === x.sd && (!x.st || (x.ft && x.ft >= x.st)))))));
    const balance = usePhysical ? (physicalUncounted ? null : x.f) : x.s,
      date = usePhysical ? (physicalUncounted ? null : x.fd) : x.sd;
    const target = weekly > 0 ? Math.ceil(weekly * settings.weeks) : null;
    const critical =
      monitored &&
      Number.isFinite(balance) &&
      target !== null &&
      balance < target;
    const validation =
      physicalUncounted || (monitored && (age(date) === null || age(date) >= settings.days));
    const comparable = !physicalUncounted && Number.isFinite(x.s) && Number.isFinite(x.f);
    const verified = comparable && x.fsource === "Manual" && x.sd === x.fd;
    const status = critical
      ? "Crítico"
      : validation || (comparable && x.s !== x.f)
        ? "A conferir"
        : verified && x.s === x.f
          ? "Conferido"
          : Number.isFinite(balance)
            ? "Referência"
            : "Sem saldo";
    return {
      id: x.code,
      p12: x.p12,
      name: x.name,
      presentation: x.segment,
      category: x.group || x.segment || "Material",
      system: x.s,
      physical: x.f,
      status,
      location: "Consultar espelho",
      weekly,
      target,
      monitored,
      critical,
      validation,
      physicalUncounted,
      decisionDate: date,
      updatedAt: [x.st, x.ft].filter(Boolean).sort().at(-1) || null,
      source: x.fsource || "Sem referência",
      subs: x.subs,
      extra: x.extra,
      family: x.family,
      raw: x,
    };
  });
}
export function currentReceipts(state) {
  return [
    ...new Map(
      state.receipts.map((row) => [
        row.day + "|" + row.code + "|" + (row.event || "principal"),
        row,
      ]),
    ).values(),
  ];
}
export function activityRows(state) {
  const names = new Map(state.items.map((x) => [x.code, x.name]));
  return state.audit
    .slice()
    .reverse()
    .map((event) => {
      let detail = {};
      try {
        detail = JSON.parse(event.detail);
      } catch {}
      const balances = [["s", "Sistêmico"], ["f", "Físico"]].flatMap(([key, label]) => {
        if (!detail?.antes || !detail?.depois || detail.antes[key] === detail.depois[key]) return [];
        const format = (n) => Number.isFinite(n) ? n.toLocaleString("pt-BR") : "Sem saldo informado";
        return [`${label}: ${format(detail.antes[key])} → ${format(detail.depois[key])}`];
      });
      const readable = balances.length ? balances.join(" · ") :
        detail?.recebido === 0 ? "Nenhuma unidade recebida." :
        event.detail?.trim().startsWith("{") ? "Registro de " + event.action.toLowerCase() : event.detail;
      return {
        title: event.action,
        name: names.get(event.code) || event.code || "Configuração",
        value: detail.quantidade !== undefined ? String(detail.quantidade) : "",
        time: displayTime(event.at),
        source: event.action,
        type: /entrada|recebimento/i.test(event.action) ? "entry" : "count",
        at: event.at,
        code: event.code,
        by: event.actor
          ? event.actor.nome + " · " + event.actor.matricula
          : null,
        detail: readable,
      };
    });
}
export function chartData(state, period) {
  const days = period === "Semana" ? 7 : 28;
  const first = Date.parse(today()) - (days - 1) * 86400000;
  const dates = Array.from({ length: 7 }, (_, i) =>
    new Date(first + i * (days / 7) * 86400000).toISOString().slice(0, 10),
  );
  const entries = Array(7).fill(0),
    counts = Array(7).fill(0);
  const bucket = (date) =>
    Math.floor((Date.parse(date.slice(0, 10)) - first) / 86400000 / (days / 7));
  for (const row of currentReceipts(state)) {
    const i = bucket(row.day);
    if (i >= 0 && i < 7 && row.confirmed > 0) entries[i]++;
  }
  for (const event of state.audit) {
    const eventDay = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(event.at));
    const i = bucket(eventDay);
    if (i < 0 || i >= 7) continue;
    if (event.action === "Entrada manual") entries[i]++;
    if (event.action === "Contagem física") counts[i]++;
  }
  return {
    series: [entries, counts],
    labels: dates.map((date) => date.slice(8, 10) + "/" + date.slice(5, 7)),
  };
}
