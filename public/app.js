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
const qtyFormat = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });

("use strict");
const seed = window.hsbBoot.state;
let state = structuredClone(seed),
  map = new Map(),
  current = "dashboard",
  search = "",
  filter = "all",
  page = 1,
  pageSize = matchMedia("(max-width:800px)").matches ? 15 : 50,
  db = null,
  storageOK = false,
  saveQueue = Promise.resolve(),
  pending = null,
  printing = false;
const $ = (id) => document.getElementById(id),
  esc = (x) =>
    String(x ?? "").replace(
      /[&<>"']/g,
      (a) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[a],
    ),
  norm = (x) =>
    String(x ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase(),
  number = (x) => typeof x === "number" && Number.isFinite(x),
  fmt = (x) => (number(x) ? qtyFormat.format(x) : "—"),
  day = todayInSP,
  stamp = () => new Date().toISOString(),
  br = (x) => (x ? String(x).slice(0, 10).split("-").reverse().join("/") : "—"),
  time = (x) =>
    x
      ? new Date(x).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })
      : "—",
  dateAge = (x) =>
    x
      ? Math.max(
          0,
          Math.floor(
            (Date.parse(day()) - Date.parse(x.slice(0, 10))) / 86400000,
          ),
        )
      : null,
  maxDay = (a, b) => [a, b].filter(Boolean).sort().at(-1) || null;
function index() {
  map = new Map(state.items.map((x) => [x.code, x]));
}
function toast(s) {
  $("toast").textContent = s;
  $("toast").style.display = "block";
  clearTimeout(toast.t);
  toast.t = setTimeout(() => ($("toast").style.display = "none"), 5500);
}
let dirty = false,
  revision = null,
  generation = 0,
  recoveryOnly = false;
window.addEventListener("beforeunload", (e) => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = "";
  }
});

// Migration from V2.1: preserve manual counts (including cleared values).
function migratePhysical(v) {
  let latest = new Map();
  for (const r of v.receipts) {
    if (number(r.saldo)) {
      let old = latest.get(r.code);
      if (!old || r.day >= old.day) latest.set(r.code, r);
    }
  }
  let changed = false;
  for (const x of v.items) {
    if (Object.hasOwn(x, "fsource")) continue;
    changed = true;
    let r = latest.get(x.code);
    if (number(x.f) || x.ft) {
      x.fsource = "Manual";
      continue;
    }
    x.fsource = null;
    if (r) {
      x.f = r.saldo;
      x.fd = r.day;
      x.ft = r.loaded;
      x.fsource = "Espelho";
      v.audit.push({
        at: stamp(),
        action: "Migração V2.2",
        code: x.code,
        detail: JSON.stringify({
          origem: "Saldo do espelho como referência física",
          saldo: x.f,
          data: x.fd,
          arquivo: r.file,
        }),
      });
    }
  }
  return changed;
}
function physicalLabel(x) {
  return !number(x.f)
    ? "Sem registro"
    : x.fsource === "Espelho"
      ? "Referência do espelho"
      : x.fsource === "Movimento"
        ? "Movimentação registrada"
        : x.fsource === null
          ? "Não conferido (zerado)"
        : "Manual / contagem";
}
function derive(x) {
  let weekly = number(x.manual) ? x.manual : number(x.cd30) ? x.cd30 * 7 : null,
    monitored = x.monitor === "Sim" || (x.monitor === "Auto" && weekly > 0),
    target =
      number(weekly) && weekly > 0
        ? Math.ceil(weekly * state.settings.weeks)
        : null,
    base = state.settings.base,
    physicalUncounted = x.fsource === null && x.f === 0,
    useF =
      base === "physical"
        ? number(x.f) && !physicalUncounted
        : base === "system"
          ? false
          : !physicalUncounted && number(x.f) &&
            (!number(x.s) ||
              (!!x.fd &&
                (!x.sd ||
                  x.fd > x.sd ||
                  (x.fd === x.sd && (!x.st || (!!x.ft && x.ft >= x.st)))))),
    stock = base === "physical" ? (physicalUncounted ? null : x.f) : useF ? x.f : x.s,
    basis = number(stock)
      ? useF || base === "physical"
        ? "Físico"
        : "Sistêmico"
      : "Sem saldo",
    last = maxDay(number(x.s) ? x.sd : null, number(x.f) && !physicalUncounted ? x.fd : null),
    decisionDate = number(stock)
      ? useF || base === "physical"
        ? x.fd
        : x.sd
      : null,
    decisionAge = dateAge(decisionDate),
    staleDecision = decisionAge === null || decisionAge >= state.settings.days,
    age = dateAge(last),
    validation = monitored && staleDecision,
    critical = monitored && number(stock) && target !== null && stock < target,
    shortage = critical ? Math.max(0, target - stock) : null,
    excess =
      monitored && number(stock) && target !== null && stock > target
        ? stock - target
        : null,
    diff = !physicalUncounted && number(x.s) && number(x.f) ? x.f - x.s : null,
    status = !monitored
      ? "Não monitorado"
      : target === null
        ? "Sem meta"
        : !number(stock)
          ? "Sem saldo"
          : critical
            ? "Crítico"
            : "Suficiente";
  return {
    ...x,
    weekly,
    monitored,
    target,
    stock,
    basis,
    last,
    decisionDate,
    decisionAge,
    staleDecision,
    age,
    validation,
    critical,
    shortage,
    excess,
    diff,
    status,
  };
}
let cacheRows = null,
  cacheDay = "";
function getRows() {
  const today = day();
  if (!cacheRows || cacheDay !== today) {
    cacheDay = today;
    cacheRows = state.items.map(derive);
  }
  return cacheRows;
}
function tags(x) {
  return `<span class="pill ${x.status === "Crítico" ? "red" : x.status === "Suficiente" ? "teal" : x.status === "Sem saldo" || x.status === "Sem meta" ? "gold" : ""}">${esc(x.status)}</span>`;
}
const { formatSubstituteBalance, indexStockSubstitutes, resupplyStatus, stockPresentation, substituteKinds, substituteRisk } = window.hsbSubstitutes;
let substitutesSource, substitutesIndex;
function itemSubstitutes(code) {
  if (substitutesSource !== state.items) {
    substitutesSource = state.items;
    substitutesIndex = indexStockSubstitutes(state.items);
  }
  return substitutesIndex(code);
}
const substituteSystem = ({ system, item }) => formatSubstituteBalance(system, item?.sd, item?.st, item?.source);
const substitutePhysical = ({ physical, item }) => formatSubstituteBalance(physical, item?.fd, item?.ft, item?.fsource);
function substituteText(entry) {
  const { code, kind, item } = entry;
  const unit = stockPresentation(item);
  return `${code}${item ? " · " + item.name + (unit ? " · " + unit : "") : " · Código sem cadastro"} | ${substituteKinds[kind]} | Sistêmico: ${substituteSystem(entry)} | Físico: ${substitutePhysical(entry)}`;
}
function subsText(x, extra = false) {
  return itemSubstitutes(x.code).entries.filter((entry) => (entry.kind !== "official") === extra).map(substituteText).join("\n") || "—";
}
function subsHtml(x, { showEmpty = false } = {}) {
  const related = itemSubstitutes(x.code);
  if (!related.entries.length) return showEmpty ? '<p class="muted">Sem similares ou substitutos no cadastro.</p>' : "";
  return `<details class="substitutes" ${printing ? "open" : ""}><summary>Similares e substitutos · ${related.entries.length}</summary>
    <ul>${related.entries.map((entry) => {
      const { code, item, kind, system } = entry;
      return `<li><strong>${item ? `<a target="_top" href="${materialLink('item/' + code, {})}">${esc(code)}</a>` : esc(code)} · ${esc(item?.name || "Código sem cadastro")}</strong>
          <small>${esc(substituteKinds[kind])}${stockPresentation(item) ? " · " + esc(stockPresentation(item)) : ""}${item?.p12 ? " · P12 " + esc(item.p12) : ""}</small>
          <small${system > 0 ? ' class="substitute-positive"' : ""}>Sistêmico ${esc(substituteSystem(entry))}</small>
          <small>Físico ${esc(substitutePhysical(entry))}</small></li>`;
    }).join("")}</ul></details>`;
}
function substituteRiskTag(code) {
  const related = itemSubstitutes(code);
  const risk = substituteRisk(related);
  return risk ? `<small class="${related.official ? "substitute-risk" : "substitute-info"}">${esc(risk)}</small>` : "";
}
function heading(k, title, desc, actions = "") {
  return `<div class="heading"><div><div class="eyebrow">${k.replace(/^\d+ \/ /, "")}</div><h1>${title}</h1><p>${desc}</p></div><div class="actions hideprint">${actions}</div></div>`;
}
function warning() {
  return !state.settings.confirmed
    ? '<div class="notice">Atenção: o campo Saldo do espelho ainda precisa ser confirmado como o estoque sob sua gestão. CD30 × 7 é uma estimativa de consumo semanal. Solicitações e devoluções são sugestões, não ordens.</div>'
    : "";
}
function kpi(label, val, desc, kind = "") {
  return `<div class="kpi ${kind}"><small>${label}</small><strong>${fmt(val)}</strong><p>${desc}</p></div>`;
}
function metric(label, n) {
  return `<div class="metric"><span>${label}</span><b>${number(n) ? fmt(n) : esc(n ?? "—")}</b></div>`;
}
const { receiptIdentity, receiptKey, planReceipts, receiptResetAt, receiptResetDay, physicalCountDay,
  receivingModes, invoiceReference, validConferenceNotes, validReceiptInvoices, invoiceQuantity, invoiceSum, invoiceReceived,
  reconcileConference, conferenceDocumentIssue, receiptPdfIdentity,
  latestReceipts, hasReceiptShortfall, stocktakeClosingDifference, attentionSourceKey, validAttentionSources } = window.hsbReceiptRules;
let receiptEvent = "principal";
function activeReceipts() {
  return latestReceipts(state.receipts);
}
let shortageCache;
function recurringShortages() {
  const today = day();
  if (shortageCache?.rows === state.receipts && shortageCache.size === state.receipts.length && shortageCache.day === today)
    return shortageCache.materials;
  const first = new Date(Date.parse(today) - 29 * 86400000).toISOString().slice(0, 10);
  const materials = new Map();
  for (const row of activeReceipts()) {
    if (!row.conference || !row.loaded || row.day < first || row.day > today || !hasReceiptShortfall(row)) continue;
    const records = materials.get(row.code) ?? [];
    records.push({ kind: "receipt", day: row.day, event: row.event || "principal", loaded: row.loaded });
    materials.set(row.code, records);
  }
  for (const records of materials.values()) records.sort((a, b) => b.day.localeCompare(a.day) || b.loaded.localeCompare(a.loaded));
  shortageCache = { rows: state.receipts, size: state.receipts.length, day: today, materials };
  return materials;
}
function criticalEvidence(code, entries) {
  if (!entries || entries.length < 2 || printing) return "";
  return `<div class="stock-exception"><small>${entries.length} manobras com falta ou parcial em 30 dias</small>
    <a class="btn operation-context-link" target="_top" href="${attentionLink(code, entries.slice(0, 5))}">Acompanhar faltas</a></div>`;
}
function receiptStatus(r) {
  return !number(r.requested) || !number(r.confirmed)
    ? "Sem confirmação"
    : r.confirmed === r.requested
      ? "Conforme"
      : r.confirmed > r.requested
        ? "Excedente"
        : r.confirmed === 0
          ? "Não atendido"
          : "Parcial";
}
function dashboard(rows) {
  let rec = activeReceipts();
  let mon = rows.filter((x) => x.monitored),
    crit = rows.filter((x) => x.critical),
    val = rows.filter((x) => x.validation),
    comp = rows.filter((x) => x.diff !== null),
    ok = comp.filter((x) => x.diff === 0),
    verified = comp.filter((x) => x.fsource === "Manual" && x.sd === x.fd),
    verifiedOk = verified.filter((x) => x.diff === 0),
    confirmed = rec.filter((r) => number(r.confirmed) && number(r.requested)),
    full = confirmed.filter((r) => r.confirmed >= r.requested),
    known = rows.filter((x) => number(x.s)),
    good = mon.filter((x) => x.status === "Suficiente"),
    unknown = mon.filter((x) => !number(x.stock)),
    lack = mon.filter((x) => x.target === null),
    zero = mon.filter((x) => x.stock === 0),
    excess = mon.filter((x) => x.excess > 0),
    alt = crit.filter((x) => itemSubstitutes(x.code).official);
  let latest = state.batches
    .map((b) => b.day)
    .sort()
    .at(-1);
  let stat = [
    "Conforme",
    "Excedente",
    "Parcial",
    "Não atendido",
    "Sem confirmação",
  ].map((s) => [s, rec.filter((r) => receiptStatus(r) === s).length]);
  let pct = (n, d) =>
    d ? ((n / d) * 100).toFixed(1).replace(".", ",") + "%" : "—";
  return (
    heading(
      "01 / Visão gerencial",
      "Dashboard de abastecimento",
      "Cobertura, disponibilidade, confiabilidade e recebimentos.",
      `${hasAccess("receipts.import") ? '<button class="btn primary" onclick="openConferenceFile()">Importar espelho do dia</button>' : ""}<button class="btn" onclick="exportAll()">Exportar relatório Excel</button><button class="btn" onclick="window.print()">Imprimir</button>`,
    ) +
    warning() +
    `<div class="grid">${kpi("Materiais cadastrados", rows.length, "Cadastro oficial HSB")}${kpi("Estoque crítico", crit.length, `${mon.length} materiais monitorados`, "red")}${kpi("Validação preventiva", val.length, `Prazo de ${state.settings.days} dias`, "gold")}${kpi("Saldos sistêmicos conhecidos", known.length, `${fmt(rows.length - known.length)} sem saldo`, "teal")}${kpi("Estoque zerado", zero.length, "Monitorados com saldo zero", "red")}${kpi("Excedentes para avaliação", excess.length, "Não representa devolução autorizada", "gold")}${kpi("Divergências de inventário", comp.length - ok.length, `${comp.length} códigos comparáveis`, "red")}${kpi("Críticos com possível bloqueio no CD", alt.length, "Substituto oficial com saldo sistêmico", "teal")}</div><div class="two"><div class="panel"><h2>Saúde dos materiais monitorados</h2><div class="bar">${[
      [crit.length, "#b6323d"],
      [good.length, "#147b68"],
      [mon.length - crit.length - good.length, "#a1b4c2"],
    ]
      .map(
        ([n, c]) =>
          `<i style="width:${mon.length ? (n / mon.length) * 100 : 0}%;background:${c}"></i>`,
      )
      .join(
        "",
      )}</div>${metric("Críticos", crit.length)}${metric("Suficientes", good.length)}${metric("Sem saldo conhecido", unknown.length)}${metric("Sem meta de consumo", lack.length)}${metric("Taxa crítica entre avaliáveis", pct(crit.length, crit.length + good.length))}</div><div class="panel"><h2>Inventário e confiabilidade</h2>${metric("Acuracidade · físico manual", pct(verifiedOk.length, verified.length))}${metric("Contagens físicas registradas", rows.filter((x) => number(x.f) && x.fsource === "Manual").length)}${metric("Físico de referência (espelho)", rows.filter((x) => number(x.f) && x.fsource === "Espelho").length)}${metric("Validação sem data", val.filter((x) => x.decisionAge === null).length)}${metric("Validação vencida", val.filter((x) => x.decisionAge !== null).length)}${metric("Último espelho", br(latest))}<p class="muted">A acuracidade exclui o físico derivado do espelho; só considera o físico manual comparável. Confira as datas dos dois registros.</p></div></div><div class="two"><div class="panel"><h2>Recebimentos · ${fmt(rec.length)} registros</h2><div class="bar">${stat.map(([s, n], i) => `<i style="width:${rec.length ? (n / rec.length) * 100 : 0}%;background:${["#147b68", "#d09b43", "#e7b65f", "#b6323d", "#a1b4c2"][i]}"></i>`).join("")}</div>${stat.map(([s, n]) => metric(s, n)).join("")}${metric("Atendimento integral ou superior", pct(full.length, confirmed.length))}</div><div class="panel"><h2>Fila operacional</h2><p>O estoque é avaliado por código. Os substitutos são apresentados separadamente, sem somar unidades ou apresentações.</p><br><div class="actions"><button class="btn primary" onclick="navigate('critical')">Abrir lista crítica</button><button class="btn" onclick="navigate('validation')">Abrir validação</button><button class="btn" onclick="navigate('inventory')">Consultar materiais</button></div><div class="actions" style="margin-top:10px"><button class="btn" onclick="exportAction('ask')">Solicitações XLSX</button><button class="btn" onclick="exportAction('return')">Excedentes XLSX</button><button class="btn" onclick="exportAction('subs')">Substitutos XLSX</button></div></div></div>`
  );
}
function match(x) {
  let q = norm(search.trim());
  if (q.startsWith("cod:")) return x.code === q.slice(4).trim();
  if (q.startsWith("p12:")) return x.p12 === q.slice(4).trim();
  return (
    !q ||
    [
      x.code,
      x.p12,
      x.name,
      x.family,
      x.segment,
      x.group,
      ...itemSubstitutes(x.code).entries.map((entry) => entry.code),
    ].some((v) => norm(v).includes(q))
  );
}
function eligibleRows(rows) {
  let a = rows.filter(match);
  if (current === "critical")
    a = a
      .filter((x) => x.critical)
      .sort(
        (x, y) =>
          x.stock / x.target - y.stock / y.target ||
          x.name.localeCompare(y.name),
      );
  else if (current === "validation")
    a = a
      .filter((x) => x.validation)
      .sort(
        (x, y) =>
          (y.decisionAge ?? 1e9) - (x.decisionAge ?? 1e9) ||
          x.name.localeCompare(y.name),
      );
  else a = a.sort((x, y) => x.name.localeCompare(y.name));
  if (filter === "critical") a = a.filter((x) => x.critical);
  if (filter === "recurring") a = a.filter((x) => (recurringShortages().get(x.code)?.length ?? 0) >= 2);
  if (filter === "cd-risk") a = a.filter((x) => itemSubstitutes(x.code).official > 0);
  if (filter === "related-balance") a = a.filter((x) => itemSubstitutes(x.code).other > 0);
  if (filter === "zero") a = a.filter((x) => x.monitored && x.stock === 0);
  if (filter === "unmon") a = a.filter((x) => !x.monitored);
  if (filter === "missingphysical") a = a.filter((x) => !number(x.f));
  if (filter === "mon") a = a.filter((x) => x.monitored);
  if (filter === "unknown") a = a.filter((x) => !number(x.stock));
  if (filter === "diff") a = a.filter((x) => x.diff !== null && x.diff !== 0);
  if (filter === "excess") a = a.filter((x) => x.excess > 0);
  if (filter === "nodate") a = a.filter((x) => x.decisionAge === null);
  if (filter === "old")
    a = a.filter((x) => x.decisionAge !== null && x.staleDecision);
  return a;
}
function table(headers, html) {
  return `<div class="tablewrap"><table role="table"><thead role="rowgroup"><tr role="row">${headers.map((h) => `<th scope="col" role="columnheader">${h}</th>`).join("")}</tr></thead><tbody>${html || `<tr><td colspan="${headers.length}" class="empty">Nenhum registro encontrado.</td></tr>`}</tbody></table></div>`;
}
function pagination(n) {
  return `<div class="pager hideprint"><span>${n ? `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, n)} de ${fmt(n)}` : "0 registros"}</span><div class="actions"><button class="btn" onclick="changePage(-1)" ${page <= 1 ? "disabled" : ""}>Anterior</button><button class="btn" onclick="changePage(1)" ${page * pageSize >= n ? "disabled" : ""}>Próxima</button></div></div>`;
}
function changePage(n) {
  page = Math.max(1, page + n);
  render();
}
function toolbar(opts) {
  return `<div class="toolbar hideprint">${current === "inventory" ? `<button class="btn primary" onclick="scanMaterial()">Ler código com a câmera</button><button class="btn" onclick="openStocktake()">Inventário físico</button>` : ""}<input id="search" type="search" aria-label="Pesquisar registros" placeholder="Buscar por código, P12 ou nome" value="${esc(search)}" oninput="search=this.value;page=1;renderTable()"><select aria-label="Filtrar registros" onchange="filter=this.value;page=1;renderTable()">${opts.map(([v, l]) => `<option value="${v}" ${filter === v ? "selected" : ""}>${l}</option>`).join("")}</select><button class="btn" onclick="exportCurrent()">Exportar Excel</button><button class="btn" onclick="printList()">Imprimir lista</button>${current === "inventory" || current === "validation" ? `<button class="btn primary" onclick="navigate('batch')">Lançamento em lote</button>` : ""}</div>`;
}
function stockView(rows) {
  let cfg = {
    critical: [
      "02 / Operação",
      "Lista crítica",
      "Veja quais materiais estão abaixo da meta e em quais casos vale revisar o envio automático com o CD.",
    ],
    validation: [
      "03 / Confiabilidade",
      "Validação preventiva",
      `Materiais monitorados cujo saldo usado na decisão está sem data ou tem ${state.settings.days} dias ou mais.`,
    ],
    inventory: [
      "04 / Operação",
      "Cadastro e estoque",
      "Busque pelo código, P12 ou nome. Toque no código para ver detalhes e editar os saldos.",
    ],
  }[current];
  let opts =
    current === "validation"
      ? [
          ["all", "Todas as pendências"],
          ["nodate", "Sem data"],
          ["old", "Prazo vencido"],
        ]
      : current === "critical"
        ? [["all", "Todos os críticos"], ["cd-risk", "Possível bloqueio no CD"], ["related-balance", "Saldo em similares ou mapeados"], ["recurring", "Com faltas recorrentes"]]
        : [
            ["all", "Todos os materiais"],
            ["mon", "Monitorados"],
            ["unmon", "Não monitorados"],
            ["critical", "Críticos"],
            ["zero", "Zerados"],
            ["missingphysical", "Sem quantidade física"],
            ["unknown", "Sem saldo"],
            ["diff", "Divergências"],
            ["excess", "Excedentes"],
          ];
  return (
    heading(...cfg) +
    warning() +
    toolbar(opts) +
    `<div id="results">${stockTable(rows)}</div>`
  );
}
function stockTable(rows) {
  let a = eligibleRows(rows);
  page = Math.min(page, Math.max(1, Math.ceil(a.length / pageSize)));
  let slice = printing ? a : a.slice((page - 1) * pageSize, page * pageSize);
  const shortages = current === "critical" ? recurringShortages() : null;
  let headers = [
    "Código / P12",
    "Descrição oficial",
    "Consumo / meta",
    "Sistêmico",
    "Físico",
    "Última ref.",
    "A solicitar",
    "Excedente",
    "Situação",
  ];
  if (current === "validation") headers.splice(6, 0, "Idade do saldo usado");
  let html = slice
    .map(
      (x) =>
        `<tr><td class="code"><button class="link" onclick="edit('${esc(x.code)}')">${esc(x.code)}</button><br><span class="muted">P12 ${esc(x.p12 || "—")}</span></td><td class="name">${esc(x.name)}<br><span class="muted">${esc(x.family)} · ${esc(x.segment)}</span>${criticalEvidence(x.code, shortages?.get(x.code))}${substituteRiskTag(x.code)}${subsHtml(x)}</td><td class="num">${fmt(x.weekly)}<br><span class="muted">Meta ${fmt(x.target)}</span></td><td class="num">${fmt(x.s)}<br><span class="muted">${br(x.sd)}<br>${x.st ? time(x.st) : "Carga sem hora"}</span></td><td class="num">${fmt(x.f)}<br><span class="muted">${br(x.fd)}<br>${x.ft ? time(x.ft) : "Sem hora registrada"}<br>${physicalLabel(x)}</span></td><td class="nowrap">${br(x.last)}<br><span class="muted">${esc(x.basis)} · ${br(x.decisionDate)}${x.staleDecision && number(x.stock) ? ' <b class="redtext">Vencido/sem data</b>' : ""}</span></td>${current === "validation" ? `<td class="redtext">${x.decisionAge === null ? "Sem data" : x.decisionAge}</td>` : ""}<td class="num redtext">${fmt(x.shortage)}</td><td class="num">${fmt(x.excess)}</td><td>${tags(x)}<br><span class="muted">${x.diff === null ? "" : `F−S: ${fmt(x.diff)}`}</span><br><span class="muted">${esc(x.monitor)}</span></td></tr>`,
    )
    .join("");
  return `<p class="muted" role="status">${fmt(a.length)} ${a.length === 1 ? "material encontrado" : "materiais encontrados"}</p>` + table(headers, html) + pagination(a.length);
}
function receiptRows() {
  let q = norm(search.trim());
  return activeReceipts()
    .filter(
      (r) =>
        (!q ||
          [r.code, r.name, r.day, r.location, r.segment].some((v) =>
            norm(v).includes(q),
          )) &&
        (filter === "all" || receiptStatus(r) === filter),
    )
    .slice()
    .sort((a, b) => b.day.localeCompare(a.day) || a.name.localeCompare(b.name));
}
function receiptsView() {
  return (
    heading(
      "05 / Movimentações",
      "Recebimentos",
      "Consulte o que chegou em cada manobra. Use os filtros para localizar faltas e entregas parciais.",
      hasAccess("receipts.import") ? '<button class="btn primary" onclick="openConferenceFile()">Importar espelho do dia</button>' : "",
    ) +
    toolbar([
      ["all", "Todas as situações"],
      ...[
        "Conforme",
        "Excedente",
        "Parcial",
        "Não atendido",
        "Sem confirmação",
      ].map((x) => [x, x]),
    ]) +
    `<div id="results">${receiptsTable()}</div>`
  );
}
function receiptsTable() {
  let a = receiptRows();
  page = Math.min(page, Math.max(1, Math.ceil(a.length / pageSize)));
  return (
    table(
      [
        "Data",
        "Código",
        "Descrição do espelho",
        "Saldo",
        "Solicitado",
        "Confirmado",
        "Diferença",
        "Localização",
        "Unidade",
        "Situação",
      ],
      (printing ? a : a.slice((page - 1) * pageSize, page * pageSize))
        .map(
          (r) =>
            `<tr><td>${br(r.day)}<br>${esc(r.event || "principal")}</td><td class="code">${map.has(r.code) ? `<button class="link" onclick="edit('${esc(r.code)}')">${esc(r.code)}</button>` : esc(r.code)}</td><td class="name">${esc(r.name)}</td><td class="num">${fmt(r.saldo)}</td><td class="num">${fmt(r.requested)}</td><td class="num">${fmt(r.confirmed)}</td><td class="num">${fmt(number(r.confirmed) && number(r.requested) ? r.confirmed - r.requested : null)}</td><td>${esc(r.location)}</td><td>${esc(r.unit || "—")}</td><td>${esc(receiptStatus(r))}</td></tr>`,
        )
        .join(""),
    ) + pagination(a.length)
  );
}
function renderTable() {
  if (!$("results")) return;
  $("results").innerHTML =
    current === "receipts" ? receiptsTable() : stockTable(getRows());
}
function navigate(v, context = {}) {
  if (
    (v === "conference" && globalConferenceMode ? !hasAccess("inventory.read") :
      ["import", "conference"].includes(v) && !hasAccess("receipts.import")) ||
    (v === "batch" && !hasAccess("inventory.write"))
  ) {
    toast("Sua conta não tem permissão para este módulo.");
    return;
  }
  if (!document.querySelector(".nav[data-view=" + CSS.escape(v) + "]")) return;
  if (v !== "email") {
    emailSeq++;
    emailBusy = false;
  }
  if (v !== "import") {
    pending = null;
    loadSeq++;
  }
  if (v !== "batch") batchPending = null;
  current = v;
  if (v === "attention") {
    attentionContext = map.has(context.code) ? context.code : "";
    attentionSearch = "";
    attentionCode = "";
    attentionEvidence = parseAttentionEvidence(context.evidence);
    attentionTab = ["mine", "overdue", "cd-risk"].includes(context.attention) ? context.attention :
      !attentionEvidence.length && state.attention?.find((entry) => entry.code === attentionContext)?.done ? "done" : "pending";
  }
  if (v === "conference") {
    if (map.has(context.code)) {
      conferenceFilter = conferenceStatusFilter = "todos";
      conferenceQuery = "cod:" + context.code;
    }
    if (context.report) conferenceReportRef = context.report;
  }
  search = "";
  filter = "all";
  page = 1;
  render();
  if (v === "attention" && hasAccess("inventory.write")) {
    if (attentionContext) selectAttentionMaterial(attentionContext, false);
    void loadAttentionTeam();
  }
  if (v === "stocktake") void loadStocktake(context.session, context.code);
  if (v === "reports" && context.relations === "1") $("pdf-related-file")?.closest("label")?.scrollIntoView();
  if (v === "conference") {
    if (globalConferenceMode) {
      void refreshGlobalConference(true);
      void refreshMirrorAttention();
      return;
    }
    void loadConferenceDrafts().then(() => {
      const draft = context.draft;
      if (current === "conference" && draft && conferenceDrafts.some((row) => row.day + "|" + row.event === draft && !draftWasRegistered(row.day, row.event)) &&
          (!conferenceDraft || conferenceDraft.cloudBlocked || conferenceDraft.date + "|" + conferenceEvent(conferenceDraft) !== draft)) void resumeConferenceDraft(draft);
    });
    void refreshMirrorAttention().then(() => {
      if (current === "conference" && conferenceDraft && !conferenceSaving) conferenceRefresh();
    });
  }
  window.scrollTo(0, 0);
}
function render() {
  index();
  let rows = getRows();
  $("today").dataset.day = day();
  $("today").textContent = "Data de referência: " + br(day());
  $("critical-count").textContent = fmt(rows.filter((x) => x.critical).length);
  $("validation-count").textContent = fmt(
    rows.filter((x) => x.validation).length,
  );
  document
    .querySelectorAll(".nav")
    .forEach((b) => b.classList.toggle("active", b.dataset.view === current));
  $("content").innerHTML =
    current === "dashboard"
      ? dashboard(rows)
      : current === "reports"
        ? reportsView(rows)
        : current === "resupply"
          ? resupplyView()
        : current === "attention"
          ? attentionView()
        : current === "stocktake"
          ? stocktakeView()
      : ["critical", "validation", "inventory"].includes(current)
        ? stockView(rows)
        : current === "receipts"
          ? receiptsView()
          : current === "conference"
            ? conferenceView()
            : current === "import"
            ? importView()
            : current === "audit"
              ? auditView()
              : current === "batch"
                ? batchView()
                : current === "email"
                  ? emailView()
                  : settingsView();
  if (current === "import") bindDrop();
  if (current === "email") emailBind();
  if (current === "conference") renderConferenceDraftOptions();
  if (stockPdfSelection && $("stock-pdf-confirm")) displayStockPdfPreview(stockPdfSelection);
  applyAccessControls();
}
function hasAccess(permission) {
  const account = window.hsbBoot.account;
  return !account || account.bootstrap || !!account.permissions?.[permission];
}
function applyAccessControls() {
  const permission =
    ["import", "conference"].includes(current)
      ? "receipts.import"
      : current === "batch"
        ? "inventory.write"
        : current === "settings"
          ? "settings.write"
          : null;
  if (permission && !hasAccess(permission)) {
    document
      .querySelectorAll(
        "#content form input,#content form select,#content form button[type=submit]",
      )
      .forEach((el) => (el.disabled = true));
  }
  const restore = $("restore");
  if (restore) restore.disabled = !hasAccess("backup.restore");
  document
    .querySelectorAll('button[onclick*="restore"]')
    .forEach((el) => (el.disabled = !hasAccess("backup.restore")));
}
function printList() {
  printing = true;
  renderTable();
  window.print();
  printing = false;
  renderTable();
}
function closeModal() {
  $("modal").classList.remove("open");
  $("dialog").innerHTML = "";
}
function showModal(html) {
  $("dialog").innerHTML = html;
  $("modal").classList.add("open");
}
function edit(c, count = false) {
  const writable = hasAccess("inventory.write");
  let x = map.get(c);
  if (!x) return;
  const d = derive(x);
  showModal(
    heading(
      "Registro individual",
      esc(c) + " · " + esc(x.p12 || "Sem P12"),
      esc(x.name),
      `<button class="btn" onclick="closeModal()">Fechar</button>`,
    ) +
      `<div class="notice info">Físico atual <strong>${fmt(x.f)}</strong> · Sistêmico atual <strong>${fmt(x.s)}</strong><br>Referência sistêmica ${br(x.sd)} · Registro físico ${time(x.ft)}</div>
      <div class="actions hideprint">
        <a class="btn operation-context-link" target="_top" href="${materialLink("item/" + c, {})}">Abrir ficha do material</a>
        ${(writable || state.attention?.some((entry) => entry.code === c && !entry.done)) ?
          `<a class="btn operation-context-link" target="_top" href="${materialLink("module/attention", { code: c })}">Atenção deste material</a>` : ""}
      </div>
      ${writable ? `<h2>${count ? "Contagem física" : "Movimentar saldo físico"}</h2>
      <form id="item-movement"><div class="formgrid">
        ${count ? '<input type="hidden" name="mode" value="physical-count"><p>Informe o total contado para definir a nova posição física.</p>' :
          '<label>Operação<select name="mode"><option value="entry">Entrada (+)</option><option value="withdrawal">Saída (−)</option></select></label>'}
        <label>${count ? "Total contado" : "Quantidade movimentada"}<input name="amount" type="number" inputmode="decimal" min="0" step="any" required></label>
        <label>Data de referência<input name="day" type="date" value="${day()}" max="${day()}" required></label>
      </div><p id="item-movement-preview" aria-live="polite"></p><p id="item-movement-status" role="status"></p>
      <div class="actions"><button class="btn primary" type="submit">${count ? "Confirmar contagem" : "Confirmar movimentação"}</button>
      <button class="btn" type="button" onclick="edit('${esc(c)}',${!count})">${count ? "Voltar para entrada e saída" : "Abrir contagem física"}</button></div></form>
      <details><summary>Parâmetros do material</summary><form id="editform"><div class="formgrid">
        <label>Consumo semanal manual<input name="manual" type="number" min="0" step="any" placeholder="Estimado: ${fmt(number(x.cd30) ? x.cd30 * 7 : null)}" value="${number(x.manual) ? x.manual : ""}"></label>
        <label>Monitorar lista crítica<select name="monitor">${["Auto", "Sim", "Não"].map((m) => `<option ${x.monitor === m ? "selected" : ""}>${m}</option>`).join("")}</select></label>
        <label>Meta atual<input readonly value="${fmt(d.target)}"></label></div><button class="btn" type="submit">Salvar parâmetros</button></form></details>` : ""}
      ${substituteRiskTag(c)}${subsHtml(x, { showEmpty: true })}`,
  );
  if (!writable) return;
  bindItemMovement(x);
  $("editform").onsubmit = async (e) => {
    e.preventDefault();
    if (failed || dirty || operationalSaving) {
      toast("Aguarde a sincronização do estoque para editar.");
      return;
    }
    const f = new FormData(e.target);
    const before = { manual: x.manual, monitor: x.monitor };
    x.manual = f.get("manual") === "" ? null : Number(f.get("manual"));
    x.monitor = f.get("monitor");
    if (before.manual === x.manual && before.monitor === x.monitor) return;
    state.audit.push({
      at: stamp(),
      action: "Parâmetros do material",
      code: x.code,
      detail: JSON.stringify({ antes: before, depois: { manual: x.manual, monitor: x.monitor } }),
    });
    if (!(await save())) return;
    closeModal();
    render();
    toast("Parâmetros salvos.");
  };
}
let operationalSaving = false;
async function reloadOperationalState() {
  const response = await hsbFetch("/api/state", { cache: "no-store" });
  if (!response.ok) throw Error("Não foi possível atualizar o estoque. Recarregue a página.");
  const fresh = await response.json();
  state = fresh;
  lastConfirmed = structuredClone(fresh);
  revision = Number(response.headers.get("X-HSB-Revision"));
  showLastChange(response.headers.get("X-HSB-Updated-At"));
  cacheRows = null;
  substituteReadAt = stamp();
}
async function sendOperationalChange(path, operation) {
  const response = await hsbFetch(path, {
    method: "POST", headers: { "Content-Type": "application/json", "X-HSB-Request": "1" },
    body: JSON.stringify(operation),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(Error(result.message || "O servidor não confirmou a alteração."), { status: response.status });
  if (window.parent !== window) window.parent.postMessage({ type: "cyara:state-saved" }, location.origin);
  return result;
}
function bindItemMovement(item) {
  const form = $("item-movement");
  const { mode, amount, day: referenceDay } = form.elements;
  const output = $("item-movement-preview");
  const status = $("item-movement-status");
  const button = form.querySelector('button[type="submit"]');
  let operation;
  function preview() {
    if (amount.value === "" || !amount.validity.valid) {
      output.textContent = "";
      return false;
    }
    const count = mode.value === "physical-count";
    const add = mode.value === "entry";
    const qty = Number(amount.value);
    const balance = item.f ?? 0;
    const total = count ? qty : add ? balance + qty : balance - qty;
    const valid = qty <= Number.MAX_SAFE_INTEGER && (count || qty > 0) &&
      (add || count || item.f !== null) && total >= 0 && total <= Number.MAX_SAFE_INTEGER;
    output.textContent = valid
      ? count ? "Novo físico: " + fmt(qty) : `Físico: ${fmt(balance)} ${add ? "+" : "−"} ${fmt(qty)} = ${fmt(total)}`
      : "Confira a quantidade e o saldo disponível antes de lançar.";
    return valid;
  }
  form.oninput = preview;
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (operationalSaving || dirty || failed || !preview()) return;
    const payload = { code: item.code, revision, mode: mode.value, amount: Number(amount.value), day: referenceDay.value };
    if (!operation || Object.keys(payload).some((key) => payload[key] !== operation[key]))
      operation = { ...payload, id: crypto.randomUUID() };
    operationalSaving = button.disabled = true;
    status.textContent = "Confirmando com o servidor…";
    try {
      await sendOperationalChange("/api/movements", operation);
      closeModal();
      try {
        await reloadOperationalState();
        render();
        toast("Movimentação confirmada.");
      } catch {
        location.reload();
      }
    } catch (error) {
      status.textContent = error.message;
      if (error.status === 409) {
        await reloadOperationalState().then(() => {
          render();
          edit(item.code, mode.value === "physical-count");
          $("item-movement-status").textContent = error.message;
        }).catch(() => { failed = true; });
      }
    } finally {
      operationalSaving = button.disabled = false;
    }
  };
}
// Local OOXML reader: no macro execution, no external connections.
const dec = new TextDecoder(),
  u16 = (v, p) => v.getUint16(p, true),
  u32 = (v, p) => v.getUint32(p, true),
  xml = (s) => {
    let d = new DOMParser().parseFromString(s, "application/xml");
    if (d.querySelector("parsererror")) throw Error("XML inválido");
    return d;
  },
  nodes = (d, n) => Array.from(d.getElementsByTagNameNS("*", n)),
  first = (d, n) => nodes(d, n)[0],
  str = (d, n) => first(d, n)?.textContent || "";
async function unzip(buffer) {
  let bytes = new Uint8Array(buffer),
    v = new DataView(buffer),
    end = -1;
  for (let p = bytes.length - 22; p >= Math.max(0, bytes.length - 65557); p--)
    if (u32(v, p) === 0x06054b50) {
      end = p;
      break;
    }
  if (end < 0) throw Error("Arquivo Excel inválido ou protegido");
  let n = u16(v, end + 10),
    p = u32(v, end + 16),
    entries = new Map(),
    total = 0;
  if (n > 10000) throw Error("Arquivo grande demais");
  for (let i = 0; i < n; i++) {
    if (p + 46 > bytes.length || u32(v, p) !== 0x02014b50)
      throw Error("ZIP inválido");
    let flags = u16(v, p + 8),
      crc = u32(v, p + 16),
      method = u16(v, p + 10),
      size = u32(v, p + 20),
      raw = u32(v, p + 24),
      nl = u16(v, p + 28),
      el = u16(v, p + 30),
      cl = u16(v, p + 32),
      off = u32(v, p + 42),
      name = dec.decode(bytes.slice(p + 46, p + 46 + nl));
    if (flags & 1) throw Error("Arquivo protegido por senha");
    total += raw;
    if (total > 200e6 || raw > 80e6) throw Error("Arquivo excede limite local");
    if (off + 30 > bytes.length || u32(v, off) !== 0x04034b50)
      throw Error("ZIP inválido");
    let start = off + 30 + u16(v, off + 26) + u16(v, off + 28);
    if (start + size > bytes.length) throw Error("Arquivo truncado");
    if (entries.has(name)) throw Error("Entrada ZIP duplicada");
    entries.set(name, {
      method,
      data: bytes.subarray(start, start + size),
      raw,
      crc,
    });
    p += 46 + nl + el + cl;
  }
  const get = async (name) => {
    let e = entries.get(name);
    if (!e) return null;
    let data;
    if (e.method === 0) data = e.data;
    else if (e.method === 8)
      data = new Uint8Array(
        await new Response(
          new Blob([e.data])
            .stream()
            .pipeThrough(new DecompressionStream("deflate-raw")),
        ).arrayBuffer(),
      );
    else throw Error("Compressão não suportada");
    if (data.length !== e.raw || crc32(data) !== e.crc)
      throw Error("XML corrompido (tamanho/CRC)");
    return dec.decode(data);
  };
  get.entries = entries;
  return get;
}
function excelDate(v) {
  if (number(v)) {
    if (v < 1 || v > 100000) return null;
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000)
      .toISOString()
      .slice(0, 10);
  }
  let s = String(v || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s) || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s))
    return s.slice(0, 10);
  let m = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
}
const asCode = (v) =>
  /^\d+$/.test(String(v ?? "").trim()) && Number(v) > 0
    ? String(v).trim()
    : null;
const asNum = (v) => {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  if (number(v)) return v;
  let s = String(v).trim();
  if (!/^-?\d+(?:[,.]\d+)?$/.test(s)) return null;
  let n = Number(s.replace(",", "."));
  return number(n) ? n : null;
};
async function readManobra(file, event = "principal", conference = false, includeWorkbook = false) {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(event))
    throw Error("Identificador de manobra inválido.");
  if (file.size > 40e6) throw Error("Arquivo maior que 40 MB.");
  let get = await unzip(await file.arrayBuffer()),
    w = xml(await get("xl/workbook.xml")),
    rel = xml(await get("xl/_rels/workbook.xml.rels")),
    sheet = nodes(w, "sheet").find(
      (s) => norm(s.getAttribute("name")) === "manobra",
    );
  if (["1", "true"].includes(first(w, "workbookPr")?.getAttribute("date1904")))
    throw Error("Calendário Excel 1904 não suportado.");
  if (!sheet) throw Error("A aba Manobra não foi encontrada.");
  let id =
      sheet.getAttribute("r:id") ||
      sheet.getAttributeNS(
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
        "id",
      ),
    target = nodes(rel, "Relationship")
      .find((r) => r.getAttribute("Id") === id)
      ?.getAttribute("Target");
  if (!target) throw Error("Aba sem referência");
  target = target.startsWith("/") ? target.slice(1) : "xl/" + target;
  let shared = await get("xl/sharedStrings.xml"),
    ss = shared
      ? nodes(xml(shared), "si").map((si) =>
          nodes(si, "t")
            .map((t) => t.textContent)
            .join(""),
        )
      : [],
    d = xml(await get(target)),
    rs = new Map(),
    ofrShared = new Set();
  for (let r of nodes(d, "row")) {
    const line = Number(r.getAttribute("r"));
    let row = {};
    for (let c of nodes(r, "c")) {
      let key = c.getAttribute("r").match(/^[A-Z]+/)?.[0],
        t = c.getAttribute("t"),
        value = first(c, "v")?.textContent ?? null;
      const formula = first(c, "f");
      if (key === "L" && formula) {
        const expression = formula.textContent.replaceAll("$", "");
        const sharedId = formula.getAttribute("t") === "shared" ? formula.getAttribute("si") : null;
        const usesConfirmation = new RegExp(`\\bK${line}\\b`, "i").test(expression) &&
          new RegExp(`\\bF${line}\\b`, "i").test(expression);
        if (usesConfirmation && sharedId !== null) ofrShared.add(sharedId);
        row.calculatedOfr = usesConfirmation || (sharedId !== null && ofrShared.has(sharedId));
      }
      if (formula && value === null) value = "!FORMULA_SEM_CACHE!";
      if (t === "s")
        value = value === null ? null : (ss[Number(value)] ?? "!ERRO_EXCEL!");
      else if (t === "inlineStr")
        value = nodes(c, "t")
          .map((x) => x.textContent)
          .join("");
      else if (t === "e") value = "!ERRO_EXCEL!";
      else if (value !== null && (!t || t === "n"))
        value = asNum(value) ?? value;
      if (key) row[key] = value;
    }
    rs.set(line, row);
  }
  const head = rs.get(8) || {};
  const required = [["C", "Código"], ["D", "Descrição"], ["F", "Qtd."]];
  if (!conference) required.push(["E", "Saldo"], ["K", "Confirmação"]);
  const missingHeaders = required.filter(([column, label]) =>
    norm(head[column]).trim().replace(/\.$/, "") !== norm(label).replace(/\.$/, ""));
  if (missingHeaders.length) {
    const fields = missingHeaders.map(([column, label]) => `${label} (${column}8)`).join(", ");
    throw Error(`Confira os cabeçalhos da aba Manobra: ${fields}.`);
  }
  if (!["hsb", "slo", "almoxarifado - slo"].includes(norm(rs.get(5)?.F).trim()))
    throw Error("Unidade diferente de HSB/SLO. Confira a célula F5.");
  let date = excelDate(rs.get(4)?.F);
  if (!validDay(date))
    throw Error("Confira a data na célula F4 da aba Manobra. Use uma data válida até hoje.");
  let recs = [],
    unknown = 0,
    missing = 0,
    seen = new Set(),
    lines = new Map();
  for (let [i, r] of rs) {
    if (i < 9) continue;
    let code = asCode(r.C);
    if (!code) {
      if (r.C != null && String(r.C).trim() && String(r.D ?? "").trim())
        throw Error("Código inválido na linha " + i);
      continue;
    }
    if (!r.D) throw Error("Descrição ausente na linha " + i);
    if (seen.has(code))
      throw Error(
        "Código repetido no mesmo espelho: " +
          code +
          ". Resolva antes de importar.",
      );
    seen.add(code);
    lines.set(code, i);
    let saldo = conference ? null : checkedQty(r.E, i, "Saldo"),
      requested = checkedQty(r.F, i, "Solicitado"),
      confirmed = conference ? null : checkedQty(r.K, i, "Confirmado");
    if (saldo === null) missing++;
    if (!map.has(code)) unknown++;
    recs.push({
      day: date,
      code,
      name: String(r.D),
      saldo,
      requested,
      confirmed,
      segment: String(r.G ?? ""),
      location: String(r.H ?? ""),
      unit: String(r.I ?? ""),
      // Excel may still carry the previous result of an OFR formula.
      ofr: r.calculatedOfr ? "" : String(r.L ?? ""),
      index: String(r.B ?? ""),
      file: file.name,
      loaded: null,
    });
  }
  if (!recs.length) throw Error("Nenhum registro encontrado.");
  let declared = asNum(rs.get(1)?.K);
  if (!conference && declared !== null && declared !== recs.length)
    throw Error(
      `Quantidade declarada (${declared}) não confere com linhas (${recs.length}).`,
    );
  if (event !== "principal") for (const r of recs) r.event = event;
  const data = { date, recs, unknown, missing, file: file.name };
  if (includeWorkbook) {
    const types = await get("[Content_Types].xml");
    data.parts = { archive: get.entries, target, sheet: d, book: w, rel, types: types ? xml(types) : null, lines, cells: rs };
  }
  return data;
}
function receiptBeforeReset(date) {
  const reset = receiptResetDay(state.audit);
  return reset && date < reset
    ? `Espelho anterior ao reinício do estoque em ${br(reset)}. Você pode revisar a planilha, mas só pode gravar manobras dessa data em diante.`
    : "";
}
function recKey(r) {
  return receiptKey(r);
}
let conferenceStatus = "", conferenceLoading = false,
  conferenceDraft = null,
  conferenceFilter = "todos",
  conferenceStatusFilter = "todos",
  conferenceQuery = "";
let conferenceMode = "mirror", conferenceInvoiceFilter = "";
const conferencePageSize = 40;
let conferenceVisibleLimit = conferencePageSize;
const conferenceParams = new URLSearchParams(location.search);
const globalConferenceMode = conferenceParams.get("global") === "1";
const adminConferencePrep = conferenceParams.get("adminPrep") === "1";
if (adminConferencePrep) conferenceMode = "mixed";
const conferenceKey =
  "cyara:conference:v2:" + String(window.hsbBoot.account?.user?.id || "bootstrap") +
  (globalConferenceMode ? ":global" : adminConferencePrep ? ":prep" : "");
const conferenceTransferKey = conferenceKey + ":handoff";
let conferenceTransferPending = null, conferenceTransferStatus = "", conferenceColleagues = null;
try { conferenceTransferPending = JSON.parse(sessionStorage.getItem(conferenceTransferKey) || "null"); } catch {}
try {
  const saved = JSON.parse(sessionStorage.getItem(conferenceKey) || "null");
  if (!globalConferenceMode && saved && Array.isArray(saved.recs) && saved.recs.length <= 10000) {
    saved.cloudDirty = Boolean(saved.cloudWriteKey) || (saved.cloudDirty ?? !saved.cloudVersion);
    conferenceDraft = saved;
  }
} catch {}
let conferenceDrafts = [], conferenceDraftTimer, conferenceCloudMessage = "";
let conferenceDraftQueue = Promise.resolve();
const conferenceEvent = (draft) => draft.event || draft.recs[0]?.event || "principal";
const conferenceLocked = () => Boolean(conferenceSaving || conferenceFinishPending || conferenceTransferPending);
const draftWasRegistered = (day, event) => state.receipts.some((row) =>
  row.conference && row.day === day && (row.event || "principal") === event);
function conferenceStore(sync = true) {
  if (globalConferenceMode) return;
  const draft = conferenceDraft;
  if (sync && draft && !conferenceBlockReason(draft)) {
    clearTimeout(conferenceDraftTimer);
    draft.cloudDirty = true;
    conferenceDraftTimer = setTimeout(() => persistConferenceDraft(draft), 450);
    setConferenceCloudMessage(navigator.onLine ? "Salvando rascunho na sua conta…" : "Sem conexão. Alterações guardadas nesta aba.");
  }
  try {
    if (conferenceDraft)
      sessionStorage.setItem(conferenceKey, JSON.stringify(conferenceDraft));
    else sessionStorage.removeItem(conferenceKey);
  } catch {
    toast("Não foi possível guardar o rascunho neste aparelho.");
  }
}
function setConferenceCloudMessage(message) {
  conferenceCloudMessage = message;
  if ($("conference-cloud-status")) $("conference-cloud-status").textContent = message;
}
function renderConferenceDraftOptions() {
  const options = $("conference-saved-drafts");
  if (!options) return;
  const selected = options.value;
  const drafts = conferenceDrafts.filter((row) => !draftWasRegistered(row.day, row.event));
  options.replaceChildren(new Option("Selecione para retomar", ""), ...drafts.map((row) =>
    new Option(`${br(row.day)} · ${row.event} · ${row.done}/${row.total} · ${row.file}${row.receivedFrom ? " · De " + row.receivedFrom : ""}`, row.day + "|" + row.event)));
  options.value = drafts.some((row) => row.day + "|" + row.event === selected) ? selected : "";
  $("conference-draft-picker").hidden = !drafts.length;
}
async function conferenceDraftApi(params, body) {
  const response = await hsbFetch("/api/conference-drafts" + (params ? "?" + new URLSearchParams(params) : ""), {
    signal: AbortSignal.timeout(12000), ...body && { method: "POST", headers: { "Content-Type": "application/json", "X-HSB-Request": "1" },
      body: JSON.stringify(body) },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(Error(result.message || "Rascunhos indisponíveis. Tente novamente."),
    { status: response.status, code: result.code });
  return result;
}
async function loadConferenceDrafts() {
  try {
    ({ drafts: conferenceDrafts } = await conferenceDraftApi());
    renderConferenceDraftOptions();
    if (conferenceDraft?.cloudDirty) void persistConferenceDraft();
  } catch {
    if (!conferenceDraft) setConferenceCloudMessage("Rascunhos da conta indisponíveis. Recarregue para tentar novamente.");
  }
}
function persistConferenceDraft(draft = conferenceDraft) {
  clearTimeout(conferenceDraftTimer);
  conferenceDraftQueue = conferenceDraftQueue.then(async () => {
    if (!draft || !draft.cloudDirty || conferenceBlockReason(draft)) return true;
    if (conferenceTransferPending || !navigator.onLine) return false;
    const { date } = draft;
    const event = conferenceEvent(draft);
    try {
      if (draft.cloudWriteKey) {
        const stored = await conferenceDraftApi({ day: date, event }).catch((error) => {
          if (error.status !== 404) throw error;
          return null;
        });
        if (stored?.writeKey === draft.cloudWriteKey) draft.cloudVersion = stored.version;
        // A versão local permanece como estava se outra aba gravou. O servidor detecta o conflito.
      }
      const { file, recs, mode = "mirror", notes = [] } = draft;
      const writeKey = crypto.randomUUID();
      draft.cloudWriteKey = writeKey;
      draft.cloudDirty = false;
      if (draft === conferenceDraft) conferenceStore(false);
      const saved = await conferenceDraftApi(null, {
        day: date, event, version: draft.cloudVersion || 0, writeKey, draft: { date, file, recs, mode, notes },
      });
      draft.cloudVersion = saved.version;
      delete draft.cloudWriteKey;
      const row = { day: date, event, file, version: saved.version, updatedAt: saved.updatedAt,
        done: recs.filter((entry) => entry.confirmed !== null).length, total: recs.length, receivedFrom: draft.handoff?.from };
      conferenceDrafts = [row, ...conferenceDrafts.filter((entry) => entry.day !== date || entry.event !== event)];
      if (draft === conferenceDraft) {
        conferenceStore(false);
        if (!draft.cloudDirty) setConferenceCloudMessage("Rascunho salvo na sua conta.");
      }
      renderConferenceDraftOptions();
      return true;
    } catch (error) {
      draft.cloudDirty = true;
      if (error.status === 409) delete draft.cloudWriteKey;
      if (error.code === "CONFERENCE_ASSIGNED") draft.cloudBlocked = error.message;
      if (draft === conferenceDraft) {
        conferenceStore(false);
        setConferenceCloudMessage((error.status ? error.message : "Conexão indisponível para salvar.") + " Seu progresso continua nesta aba.");
        if (draft.cloudBlocked && current === "conference") render();
      }
      return false;
    }
  });
  return conferenceDraftQueue;
}
window.addEventListener("online", () => {
  if (current === "conference" && globalConferenceMode) {
    if (globalPending) void saveGlobalLine();
    else void refreshGlobalConference(true);
    return;
  }
  if (current === "conference" && !conferenceTransferPending) void loadConferenceDrafts();
});
async function resumeConferenceDraft(selection) {
  const selected = selection || $("conference-saved-drafts").value;
  if (!selected || conferenceLoading || conferenceLocked()) return;
  const [day, event] = selected.split("|");
  if (conferenceDraft && !conferenceBlockReason(conferenceDraft)) {
    const same = conferenceDraft.date === day && conferenceEvent(conferenceDraft) === event;
    const saved = await persistConferenceDraft();
    if (!saved && (!same || !confirm("A versão deste aparelho tem alterações pendentes. Abrir a versão da conta e descartar as alterações desta aba?"))) return;
  }
  try {
    const result = await conferenceDraftApi({ day, event });
    await refreshMirrorAttention();
    if (current !== "conference") return;
    conferenceDraft = { ...result.draft, cloudVersion: result.version };
    conferenceTransferStatus = "";
    conferenceMode = conferenceDraft.mode || "mirror";
    conferenceInvoiceFilter = "";
    receiptEvent = event;
    conferenceFilter = conferenceStatusFilter = "todos";
    conferenceQuery = "";
    conferenceStatus = "Checklist recuperada. Continue a conferência.";
    setConferenceCloudMessage("Rascunho salvo na sua conta.");
    conferenceStore(false);
    render();
  } catch (error) {
    setConferenceCloudMessage(error.message);
  }
}
async function removeConferenceDraft() {
  if (conferenceTransferPending || conferenceFinishPending) return;
  const selected = $("conference-saved-drafts").value;
  if (!selected || conferenceLoading || conferenceSaving) return;
  const [day, event] = selected.split("|");
  if (!confirm(`Excluir a checklist da manobra ${event} de ${br(day)}? Os recebimentos já lançados ficam no histórico.`)) return;
  const isOpen = conferenceDraft?.date === day && conferenceEvent(conferenceDraft) === event;
  if (isOpen) clearTimeout(conferenceDraftTimer);
  await conferenceDraftQueue;
  const draft = conferenceDrafts.find((row) => row.day === day && row.event === event);
  if (!draft) return;
  try {
    await conferenceDraftApi(null, { day, event, version: draft.version, draft: null });
    conferenceDrafts = conferenceDrafts.filter((row) => row !== draft);
    if (isOpen && conferenceDraft?.date === day && conferenceEvent(conferenceDraft) === event) {
      conferenceDraft = null;
      conferenceStore(false);
      render();
    }
    renderConferenceDraftOptions();
    setConferenceCloudMessage("Rascunho excluído.");
  } catch (error) {
    setConferenceCloudMessage(error.message);
    void loadConferenceDrafts();
  }
}
function suggestConferenceEvent() {
  const date = conferenceDraft?.date || day();
  const used = new Set([...activeReceipts(), ...conferenceDrafts]
    .filter((row) => row.day === date).map((row) => row.event || "principal"));
  if (conferenceDraft) used.add(conferenceEvent(conferenceDraft));
  let n = 2;
  while (used.has("manobra-" + n)) n++;
  receiptEvent = "manobra-" + n;
  $("receipt-event").value = receiptEvent;
  conferenceMessage(`Identificador sugerido: ${receiptEvent}. Selecione o próximo espelho.`);
}
let attentionTab = "pending", attentionCode = "", attentionContext = "", attentionSearch = "", mirrorAttention = null, mirrorAttentionUnavailable = false;
let attentionEvidence = [], attentionTeam = null;
function materialLink(path, params) {
  const base = location.hostname === "api.cyara.com.br" ? "https://cyara.com.br" : "";
  const query = new URLSearchParams(params).toString();
  return esc(base + "/miniapp/#" + path + (query ? "?" + query : ""));
}
function attentionLink(code, sources) {
  return materialLink("module/attention", { code, evidence: JSON.stringify(sources) });
}
function parseAttentionEvidence(value) {
  try {
    const entries = JSON.parse(value || "[]");
    return validAttentionSources(entries) && entries.length <= 5 ? entries : [];
  } catch { return []; }
}
function attentionSourceLinks(sources) {
  return sources?.length ? `<ul class="attention-origins">${sources.map((source) => {
    const stocktake = source.kind === "stocktake";
    const href = stocktake ? materialLink("module/stocktake", { session: source.id }) : materialLink("module/email", {
      report: JSON.stringify([source.day, source.event, source.loaded]),
    });
    const label = stocktake ? "Ver inventário aprovado" : `Manobra ${source.event} · ${br(source.day)}`;
    return `<li><a class="btn operation-context-link" target="_top" href="${href}">${esc(label)}</a></li>`;
  }).join("")}</ul>` : "";
}
function attentionMetadata(entry) {
  return [entry.assignee?.name ? "Responsável " + entry.assignee.name : "", entry.due ?
    `${!entry.done && entry.due < day() ? "Prazo vencido" : "Prazo"} ${br(entry.due)}` : ""].filter(Boolean).join(" · ");
}
function attentionVersion(entry) {
  return entry ? entry.version ?? 1 : 0;
}
let indexedAttention = null, trackedAttention = new Map();
const noAttention = [];
const attentionList = () => mirrorAttention ?? state.attention ?? noAttention;
function attentionIndex() {
  const source = attentionList();
  if (source !== indexedAttention) {
    indexedAttention = source;
    trackedAttention = new Map(source.filter((item) => !item.done).map((item) => [item.code, item]));
  }
  return trackedAttention;
}
function attentionMatches(rows) {
  const index = attentionIndex();
  return [...new Set(rows.map((row) => row.code))].map((code) => index.get(code)).filter(Boolean);
}
async function refreshMirrorAttention() {
  try {
    const response = await hsbFetch("/api/attention", { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (response.ok) {
      const { items } = await response.json();
      if (Array.isArray(items)) {
        mirrorAttention = items;
        mirrorAttentionUnavailable = false;
        return true;
      }
    }
  } catch {}
  mirrorAttentionUnavailable = true;
  return false;
}
function attentionBanner(items, showFilter = false) {
  const unavailable = mirrorAttentionUnavailable
    ? '<p class="attention-alert" role="status">A lista de Atenção está sem atualização. O Cyara vai consultá-la novamente antes de gravar.</p>'
    : "";
  if (!items.length) return unavailable;
  return unavailable + `<section class="attention-alert" role="status" aria-label="Itens de Atenção na manobra">
    <h3>${items.length === 1 ? "1 item de Atenção na manobra" : items.length + " itens de Atenção na manobra"}</h3>
    <ul>${items.map((item) => `<li><strong>${esc(item.code)} · ${esc(map.get(item.code)?.name || item.code)}</strong>
      ${item.note ? `<span>${esc(item.note)}</span>` : ""}${attentionMetadata(item) ? `<span>${esc(attentionMetadata(item))}</span>` : ""}</li>`).join("")}</ul>
    ${showFilter ? '<button type="button" class="btn" onclick="conferenceStatusFilter=\'attention\';conferenceRefresh()">Filtrar itens de Atenção</button>' : ""}
    </section>`;
}
async function reviewMirrorAttention(rows) {
  if (!(await refreshMirrorAttention()))
    throw Error("Não foi possível consultar a lista de Atenção. A checklist foi mantida. Tente finalizar novamente.");
  const items = attentionMatches(rows);
  if (!items.length) return [];
  const sample = items.slice(0, 5).map((item) => item.code).join(", ");
  const extra = items.length > 5 ? ` e mais ${items.length - 5}` : "";
  const label = items.length === 1 ? "1 item" : `${items.length} itens`;
  if (!confirm(`Há ${label} de Atenção nesta manobra (${sample}${extra}). Confirma que revisou as orientações da checklist?`))
    return null;
  return items.map(({ code, at }) => ({ code, at }));
}
function attentionEntries(tab, code = "", entries = state.attention ?? [], relatedFor = itemSubstitutes) {
  const owner = window.hsbBoot.account?.user?.id;
  return entries.filter((entry) => (!code || entry.code === code) && entry.done === (tab === "done") &&
    (tab !== "mine" || (owner && entry.assignee?.id === owner)) &&
    (tab !== "overdue" || (entry.due && entry.due < day())) && (tab !== "cd-risk" || relatedFor(entry.code).official));
}
function findAttentionEntries(entries, query, byCode = map, relatedFor = itemSubstitutes) {
  const term = norm(query.trim());
  if (!term) return entries;
  return entries.filter(({ code }) => {
    if (norm(`${code} ${byCode.get(code)?.name ?? ""}`).includes(term)) return true;
    return relatedFor(code).entries.some((entry) => norm(`${entry.code} ${entry.item?.name ?? ""}`).includes(term));
  });
}
function attentionView() {
  const list = state.attention ?? [];
  const done = attentionTab === "done";
  const writable = hasAccess("inventory.write");
  const visible = findAttentionEntries(attentionEntries(attentionTab, attentionContext), attentionSearch);
  const tabs = [["pending", "Pendentes"], ...(window.hsbBoot.account?.user?.id ? [["mine", "Minhas"]] : []),
    ["overdue", "Atrasadas"], ["cd-risk", "Risco no CD"], ["done", "Concluídos"]];
  const editing = list.find((entry) => entry.code === attentionCode);
  return `<section class="panel attention-panel">
    <h1>Observatório</h1><p>Acompanhe os materiais em Atenção e consulte os saldos dos similares e substitutos.</p>
    <div class="actions">
      ${visible.length ? '<button id="attention-export" type="button" class="btn primary" onclick="exportObservatory()">Baixar planilha</button>' : ""}
      <a class="btn operation-context-link" target="_top" href="${materialLink('module/resupply', {})}">Abrir Resuprimentos</a>
    </div>
    <p id="attention-export-status" role="status" hidden></p>
    ${attentionContext ? `<div class="actions"><strong>${esc(attentionContext)} · ${esc(map.get(attentionContext)?.name)}</strong>
      <button type="button" class="btn" onclick="navigate('attention')">Ver checklist completa</button></div>` : ""}
    ${writable ? `<form id="attention-form" onsubmit="saveAttentionForm(event)">
      <label>Buscar material por código ou nome<input id="attention-query" type="search" maxlength="120" autocomplete="off" aria-controls="attention-options" oninput="searchAttentionMaterial()"></label>
      <div id="attention-options" aria-live="polite"></div>
      <p id="attention-selected" aria-live="polite">${attentionCode ? esc(attentionCode + " · " + map.get(attentionCode)?.name) : ""}</p>
      <div id="attention-substitutes">${attentionCode ? substituteRiskTag(attentionCode) + subsHtml({ code: attentionCode }, { showEmpty: true }) : ""}</div>
      <label>O que precisa ser conferido? <span class="muted">(opcional)</span>
        <textarea id="attention-note" maxlength="240" rows="2" placeholder="Ex.: verificar o lote e avisar a coordenação"></textarea></label>
      <div class="formgrid"><div><label for="attention-assignee">Responsável</label>
      <select id="attention-assignee" ${attentionTeam ? "" : "disabled"}>${attentionAssigneeOptions(editing?.assignee)}</select></div>
      <div><label for="attention-due">Prazo</label><input id="attention-due" type="date" value="${esc(editing?.due ?? "")}"></div></div>
      ${attentionEvidence.length ? `<div id="attention-new-evidence"><p>${editing?.done ? "Guardar reabre esta pendência." : "As referências abaixo serão vinculadas ao material."}</p>${attentionSourceLinks(attentionEvidence)}</div>` : ""}
      <button class="btn primary" type="submit" id="attention-save" ${attentionCode ? "" : "disabled"}>Guardar na lista</button>
    </form>` : ""}
    <p id="attention-status" role="status"></p>
    <div class="actions" aria-label="Filtrar checklist">
      ${tabs.map(([tab, label]) => `<button class="btn ${tab === attentionTab ? "primary" : ""}" type="button" aria-pressed="${tab === attentionTab}" onclick="setAttentionTab('${tab}')">${label} · ${attentionEntries(tab).length}</button>`).join("")}
    </div>
    <form class="attention-list-search" onsubmit="event.preventDefault();setAttentionSearch(this.elements.query.value)">
      <label>Buscar na lista<input name="query" type="search" maxlength="120" value="${esc(attentionSearch)}" placeholder="Código, descrição ou substituto"></label>
      <button type="submit" class="btn">Filtrar lista</button>
      ${attentionSearch ? '<button type="button" class="btn" onclick="setAttentionSearch(\'\')">Limpar busca</button>' : ""}
    </form>
    ${attentionSearch ? `<p role="status">${visible.length} ${visible.length === 1 ? "material encontrado" : "materiais encontrados"}</p>` : ""}
    <ul class="attention-checklist">${visible
      .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999") || (b.updatedAt ?? b.at).localeCompare(a.updatedAt ?? a.at))
      .map((entry) => `<li><div><strong>${esc(map.get(entry.code)?.name || entry.code)}</strong>
        <small>Código ${esc(entry.code)} · ${time(entry.updatedAt ?? entry.at)}</small>
        ${attentionMetadata(entry) ? `<small>${esc(attentionMetadata(entry))}</small>` : ""}${entry.note ? `<p>${esc(entry.note)}</p>` : ""}
        ${substituteRiskTag(entry.code)}${subsHtml(entry, { showEmpty: true })}
        ${entry.sources?.length ? `<details><summary>${entry.sources.length} referência(s) de origem</summary>${attentionSourceLinks(entry.sources)}</details>` : ""}
        <a class="btn operation-context-link" target="_top" href="${materialLink('item/' + entry.code, {})}">Ver material</a></div>
        ${writable ? `<label class="attention-check"><input type="checkbox" ${entry.done ? "checked" : ""} onchange="toggleAttention(this,'${esc(entry.code)}')">Concluído</label>
        <button type="button" class="btn" onclick="selectAttentionMaterial('${esc(entry.code)}')">Editar orientação</button>` : ""}</li>`).join("") ||
        `<li>${attentionSearch ? "Nenhum material corresponde à busca neste filtro." : done ? "Nenhum item concluído." : "Nenhum material aguardando atenção."}</li>`}</ul>
    </section>`;
}
let attentionExporting = false;
async function exportObservatory() {
  if (attentionExporting) return;
  const tab = attentionTab;
  const code = attentionContext;
  const query = attentionSearch;
  const button = $("attention-export");
  const status = $("attention-export-status");
  attentionExporting = true;
  button.disabled = true;
  button.textContent = "Consultando saldos…";
  status.hidden = true;
  try {
    const response = await hsbFetch("/api/state", { cache: "no-store", signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw Error();
    const snapshot = await response.json();
    if (current !== "attention" || tab !== attentionTab || code !== attentionContext || query !== attentionSearch) return;
    const byCode = new Map(snapshot.items.map((item) => [item.code, item]));
    const relatedFor = indexStockSubstitutes(snapshot.items);
    const entries = findAttentionEntries(attentionEntries(tab, code, snapshot.attention ?? [], relatedFor), query, byCode, relatedFor);
    if (!entries.length) {
      status.textContent = "Este filtro ficou sem itens. Reabra o Observatório para atualizar a lista.";
      status.hidden = false;
      return;
    }
    const rows = entries.flatMap((entry) => {
      const item = byCode.get(entry.code);
      const principal = [entry.code, item?.name, item?.s, item?.f === 0 && item.fsource === null ? null : item?.f];
      const { entries: related } = relatedFor(entry.code);
      return related.length ? related.map(({ code: relatedCode, item: substitute, kind, system, physical }) =>
        [...principal, relatedCode, substitute?.name || "Código sem cadastro", substituteKinds[kind], system, physical]) : [principal];
    });
    writeXlsx([{ name: "Observatório", headers: ["Código", "Descrição", "Saldo sistêmico", "Físico",
      "Código relacionado", "Descrição relacionada", "Vínculo", "Saldo sistêmico relacionado", "Físico relacionado"],
      freezeCode: true, widths: [15, 42, 18, 13, 18, 42, 29, 31, 22], rows }], "Cyara_Observatorio_" + day());
  } catch {
    status.textContent = "Não foi possível consultar os saldos. Tente baixar a planilha novamente.";
    status.hidden = false;
  } finally {
    attentionExporting = false;
    button.disabled = false;
    button.textContent = "Baixar planilha";
  }
}
function attentionAssigneeOptions(selected) {
  const team = attentionTeam ?? [];
  const inactive = selected && !team.some(({ id }) => id === selected.id) ?
    `<option value="${esc(selected.id)}" selected>${esc(selected.name)}</option>` : "";
  return `<option value="">Sem responsável</option>${inactive}${team.map((user) =>
    `<option value="${esc(user.id)}" ${user.id === selected?.id ? "selected" : ""}>${esc(user.name)}${user.cargo ? " · " + esc(user.cargo) : ""}</option>`).join("")}`;
}
async function loadAttentionTeam() {
  try {
    const response = await hsbFetch("/api/attention/team", { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!response.ok) return;
    ({ users: attentionTeam } = await response.json());
    if (current !== "attention" || !$("attention-assignee")) return;
    const select = $("attention-assignee");
    const selected = (state.attention ?? []).find((entry) => entry.code === attentionCode)?.assignee;
    const value = select.value || selected?.id || "";
    select.innerHTML = attentionAssigneeOptions(selected);
    select.value = value;
    select.disabled = false;
  } catch {}
}
function attentionFormDraft() {
  return { note: $("attention-note")?.value, due: $("attention-due")?.value, assignee: $("attention-assignee")?.value };
}
function restoreAttentionForm(values) {
  if (!attentionCode || values.note === undefined || !$("attention-note")) return;
  $("attention-query").value = attentionCode;
  $("attention-note").value = values.note;
  $("attention-due").value = values.due;
  if ([...$("attention-assignee").options].some((option) => option.value === values.assignee)) $("attention-assignee").value = values.assignee;
}
function setAttentionTab(tab) {
  const input = attentionFormDraft();
  attentionTab = tab;
  render();
  restoreAttentionForm(input);
}
function setAttentionSearch(query) {
  const input = attentionFormDraft();
  attentionSearch = query.trim();
  render();
  restoreAttentionForm(input);
  document.querySelector(".attention-list-search input")?.focus({ preventScroll: true });
}
function searchAttentionMaterial() {
  const term = norm($("attention-query").value.trim());
  const options = $("attention-options");
  attentionCode = "";
  if ($("attention-new-evidence")) $("attention-new-evidence").hidden = true;
  $("attention-save").disabled = true;
  $("attention-selected").textContent = "";
  $("attention-substitutes").replaceChildren();
  if (!term) {
    options.replaceChildren();
    return;
  }
  const matches = state.items.filter((item) => item.code === term ||
    item.code.startsWith(term) || norm(item.name).includes(term))
    .sort((a, b) => Number(b.code === term) - Number(a.code === term)).slice(0, 8);
  options.innerHTML = matches.map((item) => `<button class="btn" type="button" onclick="selectAttentionMaterial('${esc(item.code)}')">
    ${esc(item.code)} · ${esc(item.name)}</button>`).join("") || "<p>Nenhum material encontrado.</p>";
}
function selectAttentionMaterial(code, focus = true) {
  const item = map.get(code);
  if (!item) return;
  attentionCode = code;
  if ($("attention-new-evidence")) $("attention-new-evidence").hidden = code !== attentionContext;
  $("attention-query").value = code;
  $("attention-options").replaceChildren();
  $("attention-selected").textContent = code + " · " + item.name;
  $("attention-substitutes").innerHTML = substituteRiskTag(code) + subsHtml(item, { showEmpty: true });
  $("attention-save").disabled = false;
  const entry = (state.attention ?? []).find((row) => row.code === code);
  $("attention-note").value = entry?.note ?? "";
  $("attention-due").value = entry?.due ?? "";
  $("attention-assignee").innerHTML = attentionAssigneeOptions(entry?.assignee);
  if (focus) $("attention-note").focus();
}
async function updateAttention(change) {
  const status = $("attention-status");
  if (operationalSaving || dirty || failed) {
    status.textContent = "Aguarde a sincronização antes de mudar a lista.";
    return false;
  }
  operationalSaving = true;
  status.textContent = "Confirmando na lista de Atenção…";
  try {
    await sendOperationalChange("/api/attention", { ...change, revision });
    try {
      await reloadOperationalState();
    } catch {
      location.reload();
      return true;
    }
    mirrorAttention = null;
    attentionCode = "";
    attentionEvidence = [];
    attentionTab = change.done ? "done" : "pending";
    render();
    if ($("attention-status")) $("attention-status").textContent = "Checklist atualizada.";
    return true;
  } catch (error) {
    if (error.status === 409) {
      const input = attentionFormDraft();
      await reloadOperationalState().then(() => {
        render();
        restoreAttentionForm(input);
      }).catch(() => {});
    }
    if ($("attention-status")) $("attention-status").textContent = error.message;
    return false;
  } finally {
    operationalSaving = false;
  }
}
function saveAttentionForm(event) {
  event.preventDefault();
  if (!attentionCode) return;
  const entry = (state.attention ?? []).find((row) => row.code === attentionCode);
  const select = $("attention-assignee");
  const evidence = attentionCode === attentionContext ? attentionEvidence : [];
  void updateAttention({ code: attentionCode, note: $("attention-note").value,
    done: evidence.length ? false : entry?.done ?? false, expectedVersion: attentionVersion(entry),
    due: $("attention-due").value || null, ...(select.disabled ? {} : { assigneeId: select.value || null }), evidence,
  });
}
async function toggleAttention(input, code) {
  const done = input.checked;
  input.disabled = true;
  const entry = (state.attention ?? []).find((row) => row.code === code);
  if (!(await updateAttention({ code, done, expectedVersion: attentionVersion(entry) }))) input.checked = !done;
  input.disabled = false;
}
function conferenceCategory(r) {
  const segment = norm(r.segment).trim();
  if (/^medicamentos?\b/.test(segment)) return "medicamentos";
  if (/^(correlatos?|materia(?:l|is))\b/.test(segment))
    return "materiais";
  return "outros";
}
function conferenceNextPending() {
  const rows = visibleConferenceRows();
  const next = rows.findIndex((row) => conferenceVisibleQuantity(row) === null);
  if (next < 0) {
    $("conference-next-message").textContent = "Nenhum pendente nesta seleção. Altere os filtros para ver outros itens.";
    return;
  }
  if (next >= conferenceVisibleLimit) {
    conferenceVisibleLimit = (Math.floor(next / conferencePageSize) + 1) * conferencePageSize;
    conferenceRefresh();
  }
  $("conference-next-message").textContent = "";
  const pending = rows[next];
  const line = document.querySelector(`[data-conference-code="${CSS.escape(pending.code)}"]`);
  const input = [...(line?.querySelectorAll("[data-invoice-received]") ?? [])].find((field) => !field.value) ??
    line?.querySelector('input[type=number]');
  input?.scrollIntoView({ block: "center" });
  input?.focus({ preventScroll: true });
}
function conferenceVisibleQuantity(row) {
  const invoice = row.invoiceLines?.find((line) => line.number === conferenceInvoiceFilter);
  return invoice ? invoice.confirmed : row.confirmed;
}
function conferenceStatusLabel(row) {
  const quantity = conferenceVisibleQuantity(row);
  if (quantity === null) return "Pendente";
  if (quantity === 0) return "Faltou";
  const { short, over } = conferenceVariances(row);
  return short && over ? "Falta e sobra por NF" : short ? "Recebimento parcial" : over ? "Sobra" : "Recebido";
}
function conferenceVariances(row, filter = conferenceInvoiceFilter) {
  const invoice = row.invoiceLines?.find((line) => line.number === filter);
  const lines = invoice ? [invoice] : row.invoiceLines?.length && filter !== "mirror" ? row.invoiceLines :
    [{ expected: row.requested, confirmed: row.confirmed }];
  return {
    short: lines.some((line) => number(line.expected) && number(line.confirmed) && line.confirmed < line.expected),
    over: lines.some((line) => number(line.expected) && number(line.confirmed) && line.confirmed > line.expected),
  };
}
function conferenceSourceLabel(row) {
  if (conferenceDraft.mode === "invoice" || row.invoiceOnly) return "Só na nota fiscal";
  if (row.invoiceLines?.length) return "Espelho e nota fiscal";
  return "Só no espelho";
}
function matchesConferenceDocument(row) {
  if (!conferenceInvoiceFilter) return true;
  if (conferenceInvoiceFilter === "mirror") return !row.invoiceOnly;
  if (conferenceInvoiceFilter === "unlinked") return !row.invoiceLines?.length;
  if (conferenceInvoiceFilter === "invoice-only") return row.invoiceOnly === true;
  return row.invoiceLines?.some((line) => line.number === conferenceInvoiceFilter);
}
function matchesConferenceStatus(row) {
  const qty = conferenceVisibleQuantity(row);
  if (conferenceStatusFilter === "divergencias") {
    const { short, over } = conferenceVariances(row);
    return short || over;
  }
  return conferenceStatusFilter === "todos" ||
    (conferenceStatusFilter === "pendentes" && qty === null) ||
    (conferenceStatusFilter === "faltas" && qty === 0) ||
    (conferenceStatusFilter === "attention" && attentionIndex().has(row.code));
}
function visibleConferenceRows() {
  if (!conferenceDraft) return [];
  const q = norm(conferenceQuery.trim());
  return conferenceDraft.recs.filter(
    (r) =>
      (conferenceFilter === "todos" ||
        conferenceCategory(r) === conferenceFilter) && matchesConferenceStatus(r) &&
      matchesConferenceDocument(r) &&
      (!q || (q.startsWith("cod:") ? r.code === q.slice(4).trim() : q.startsWith("nf:") ?
        r.invoiceLines?.some((line) => norm(line.number).includes(q.slice(3).trim())) :
        norm([r.code, r.name, ...(r.invoiceLines ?? []).map((line) => line.number)].join(" ")).includes(q))),
  );
}
function conferenceSummary(done, readOnly) {
  const total = conferenceDraft.recs.length;
  const divergent = conferenceDraft.recs.filter((row) => {
    const { short, over } = conferenceVariances(row, "");
    return short || over;
  }).length;
  return `<div class="conference-summary"><strong>${done} de ${total} conferidos</strong><span>${total - done} pendentes · ${divergent} com divergência</span><progress aria-label="Progresso da conferência" max="${total}" value="${done}"></progress>${readOnly ? "<strong>Somente consulta</strong>" : done < total ? '<button type="button" class="btn" onclick="conferenceNextPending()">Ir ao próximo pendente</button><span id="conference-next-message" role="status"></span>' : globalConferenceMode && !canManageGlobal() ? "<strong>Pronta para fechamento pelo Admin.</strong>" : adminConferencePrep && !globalConferenceMode ? "<strong>Checklist pronta para revisão.</strong>" : "<strong>Tudo conferido. Você já pode finalizar.</strong>"}</div>`;
}
function showMoreConferenceRows() {
  conferenceVisibleLimit += conferencePageSize;
  conferenceRefresh();
  const rows = $("conference-content").querySelectorAll(".conference-row");
  rows[conferenceVisibleLimit - conferencePageSize]?.scrollIntoView({ block: "center" });
  $("conference-more")?.focus({ preventScroll: true });
}
function conferenceBlockReason(draft) {
  if (!draft) return "";
  if (draft.cloudBlocked) return draft.cloudBlocked;
  const old = receiptBeforeReset(draft.date);
  if (old) return old;
  const registered = new Set(activeReceipts().map(receiptIdentity));
  if (draftWasRegistered(draft.date, conferenceEvent(draft)) ||
      draft.recs.some((row) => registered.has(receiptIdentity(row))))
    return "Já existe recebimento para um item desta data e manobra. Se for outra entrega, escolha outro identificador em Segunda manobra do mesmo dia e importe de novo.";
  return "";
}
function conferenceRows() {
  if (!conferenceDraft) return "";
  const rows = visibleConferenceRows();
  const readOnly = Boolean(conferenceBlockReason(conferenceDraft) || conferenceFinishPending || conferenceTransferPending ||
    (globalConferenceMode && (!hasAccess("receipts.import") || globalPending)));
  const done = conferenceDraft.recs.filter((r) => r.confirmed !== null).length;
  const tracked = attentionMatches(conferenceDraft.recs);
  const index = attentionIndex();
  return `<p class="conference-subcopy">${esc(conferenceDraft.file)} · ${br(conferenceDraft.date)} · ${receivingModes[conferenceDraft.mode || "mirror"]}</p>${conferenceInvoicePanel(readOnly || globalConferenceMode)}${attentionBanner(tracked, true)}${conferenceDraft.recs.length ? conferenceSummary(done, readOnly) : ""}<div class="conference-filter"><label>Exibir<select aria-label="Filtrar segmento" onchange="conferenceFilter=this.value;conferenceVisibleLimit=conferencePageSize;conferenceRefresh()"><option value="todos" ${conferenceFilter === "todos" ? "selected" : ""}>Todos</option><option value="medicamentos" ${conferenceFilter === "medicamentos" ? "selected" : ""}>Medicamentos</option><option value="materiais" ${conferenceFilter === "materiais" ? "selected" : ""}>Materiais / correlatos</option><option value="outros" ${conferenceFilter === "outros" ? "selected" : ""}>Outros ou sem classificação</option></select></label><label>Situação<select aria-label="Filtrar situação" onchange="conferenceStatusFilter=this.value;conferenceVisibleLimit=conferencePageSize;conferenceRefresh()">
<option value="todos" ${conferenceStatusFilter === "todos" ? "selected" : ""}>Todos</option>
<option value="pendentes" ${conferenceStatusFilter === "pendentes" ? "selected" : ""}>Só pendentes</option>
<option value="faltas" ${conferenceStatusFilter === "faltas" ? "selected" : ""}>Só faltas</option>
<option value="divergencias" ${conferenceStatusFilter === "divergencias" ? "selected" : ""}>Divergências</option>
<option value="attention" ${conferenceStatusFilter === "attention" ? "selected" : ""}>Só itens de Atenção</option>
</select></label><label>Buscar<input type="search" aria-label="Buscar na checklist" placeholder="Código, descrição ou NF" value="${esc(conferenceQuery)}" oninput="conferenceQuery=this.value;conferenceVisibleLimit=conferencePageSize;conferenceRefresh(true)"></label>${conferenceInvoiceFilterControl()}</div><div class="conference-list">${rows.slice(0, conferenceVisibleLimit).map((r) => `<article class="conference-row${index.has(r.code) ? " needs-attention" : ""}" data-conference-code="${esc(r.code)}"><div><span class="conference-item-status">${conferenceStatusLabel(r)}</span><strong>${esc(r.name)}</strong>${conferenceDraft.mode && conferenceDraft.mode !== "mirror" ? `<small>${conferenceSourceLabel(r)}</small>` : ""}<small>Código ${esc(r.code)} · Solicitado ${fmt(r.requested)} ${esc(r.unit || "")}</small><small>${esc(r.segment || "Sem segmento")}</small>${index.has(r.code) ? `<small class="row-attention">Atenção${index.get(r.code).note ? ": " + esc(index.get(r.code).note) : ""}</small>` : ""}${conferenceMaterialLinks(r.code)}</div>${conferenceRowInputs(r, readOnly)}</article>`).join("") || "<p>Nenhum item neste filtro.</p>"}</div>${rows.length > conferencePageSize ? `<div class="conference-page"><span>${Math.min(rows.length, conferenceVisibleLimit)} de ${rows.length} itens exibidos</span>${rows.length > conferenceVisibleLimit ? '<button type="button" class="btn" id="conference-more" onclick="showMoreConferenceRows()">Mostrar mais itens</button>' : ""}</div>` : ""}<div class="conference-end">${readOnly || (globalConferenceMode && !canManageGlobal()) || (adminConferencePrep && !globalConferenceMode) ? "" : `<p>Ao finalizar, somente as quantidades recebidas são somadas ao saldo físico. Falta registra entrada zero e preserva saldos anteriores.</p><button class="btn primary" onclick="conferenceFinish()" ${conferenceSaving || !conferenceDraft.recs.length || done !== conferenceDraft.recs.length ? "disabled" : ""}>Finalizar conferência</button>`}</div>`;
}
function conferenceInvoiceOptions(notes, selected = "") {
  return notes.map((note) => `<option value="${esc(note)}" ${note === selected ? "selected" : ""}>NF ${esc(note)}</option>`).join("");
}
function conferenceInvoiceFilterControl() {
  const notes = conferenceDraft.notes ?? [];
  if (!notes.length) return "";
  return `<label>Documento<select aria-label="Conferir por documento" onchange="conferenceInvoiceFilter=this.value;conferenceVisibleLimit=conferencePageSize;conferenceRefresh()">
    <option value="">Todos os itens</option>${conferenceDraft.mode === "mixed" ?
      [["mirror", "Espelho completo"], ["unlinked", "Espelho sem NF vinculada"], ["invoice-only", "Só nas notas"]].map(([value, label]) =>
        `<option value="${value}" ${conferenceInvoiceFilter === value ? "selected" : ""}>${label}</option>`).join("") : ""}
    ${conferenceInvoiceOptions(notes, conferenceInvoiceFilter)}</select></label>`;
}
function conferenceInvoicePanel(readOnly) {
  if (!conferenceDraft.mode || conferenceDraft.mode === "mirror") {
    return readOnly ? "" : '<button class="btn" type="button" onclick="enableConferenceInvoices()">Incluir notas fiscais neste espelho</button>';
  }
  const notes = conferenceDraft.notes ?? [];
  const counts = new Map();
  const sources = new Map();
  for (const row of conferenceDraft.recs) {
    for (const line of row.invoiceLines ?? []) {
      counts.set(line.number, (counts.get(line.number) ?? 0) + 1);
      if (line.pdf) sources.set(line.number, line.pdf);
    }
  }
  if (globalConferenceMode) {
    if (!notes.length) return "";
    return `<details class="global-document-summary"><summary>${notes.length} ${notes.length === 1 ? "nota fiscal" : "notas fiscais"}</summary>
      <ul class="invoice-tags">${notes.map((note) => `<li><span><strong>NF ${esc(note)}</strong> · ${counts.get(note) ?? 0} itens${sources.has(note) ? " · Controle " + esc(sources.get(note).control) : ""}</span></li>`).join("")}</ul></details>`;
  }
  return `<section class="conference-invoices" aria-label="Notas fiscais da manobra"><h3>Notas fiscais</h3>
    ${!readOnly ? `<form class="invoice-inline" onsubmit="addConferenceInvoice(event)"><label>Número ou referência da NF<input id="conference-invoice-reference" maxlength="36" required placeholder="Ex.: 001234 / S2"></label>
      <button type="submit" class="btn">Adicionar NF</button></form>` : ""}
    ${notes.length ? `<ul class="invoice-tags">${notes.map((note, index) => {
      const count = counts.get(note) ?? 0;
      const source = sources.get(note);
      return `<li><span><strong>NF ${esc(note)}</strong> · ${count ? `${count} item(ns)` : "Aguardando vínculo"}${source ? ` · PDF controle ${esc(source.control)}` : ""}</span>
        ${!readOnly && source ? `<button type="button" class="btn" onclick="removeConferencePdfNote(${index})">Retirar PDF da NF ${esc(note)}</button>` :
          !readOnly && !count ? `<button type="button" class="btn" onclick="removeConferenceInvoice(${index})" aria-label="Remover NF ${esc(note)}">Remover</button>` : ""}</li>`;
    }).join("")}</ul>` : ""}
    ${!readOnly && notes.length ? `${conferenceDraft.mode === "mixed" ? '<details data-invoice-item-picker><summary>Adicionar item de uma NF</summary>' : ""}<form class="invoice-inline invoice-new-item" onsubmit="addConferenceInvoiceItem(event)">
      <label>Nota do item<select name="invoice" required>${conferenceInvoiceOptions(notes, conferenceInvoiceFilter)}</select></label>
      <label>Buscar material<input id="conference-invoice-material" type="search" autocomplete="off" placeholder="Código ou descrição" oninput="searchConferenceInvoiceMaterial(this.value)"></label>
      <div id="conference-invoice-results" aria-live="polite"></div><p id="conference-invoice-chosen" role="status"></p>
      <label>Quantidade declarada na NF<input name="expected" type="number" min="0" step="any" inputmode="decimal" required></label>
      <button type="submit" id="conference-invoice-add-item" class="btn primary" disabled>Adicionar item à nota</button>
    </form>${conferenceDraft.mode === "mixed" ? "</details>" : ""}` : ""}
  </section>`;
}
function conferenceRowInputs(row, readOnly) {
  const verify = readOnly ? "disabled" : "";
  const structural = !readOnly && !globalConferenceMode;
  const code = esc(row.code);
  const lines = row.invoiceLines ?? [];
  const outstanding = (conferenceDraft.notes ?? []).filter((note) => !lines.some((line) => line.number === note));
  const noteFilter = (conferenceDraft.notes ?? []).includes(conferenceInvoiceFilter) ? conferenceInvoiceFilter : "";
  const mismatch = conferenceInvoiceMismatch(row);
  const allocation = row.invoiceLines?.length ? `<p data-invoice-total>${conferenceInvoiceTotal(row)}</p>
    ${row.priorMirrorConfirmation !== undefined ? `<p class="substitute-info">Já conferido com o espelho: ${fmt(row.priorMirrorConfirmation)}. Distribua esse total entre as notas conforme a entrega.</p>` : ""}
    <p data-invoice-mismatch class="attention-alert" ${mismatch ? "" : "hidden"}>${mismatch}</p>
    ${lines.map((line, index) => (!noteFilter || noteFilter === line.number) ? `<div class="invoice-line">
      <strong>NF ${esc(line.number)}${line.unit ? " · " + esc(line.unit) : ""}</strong><div class="invoice-inline"><label>Declarado na NF<input aria-label="Declarado ${code} NF ${esc(line.number)}" type="number" inputmode="decimal" min="0" step="any" value="${line.expected}" ${structural && !line.pdf ? "" : "readonly"} onchange="editConferenceInvoiceLine('${code}',${index},'expected',this.value)"></label>
      <label>Recebido na NF<input data-invoice-received="${index}" aria-label="Recebido ${code} NF ${esc(line.number)}" type="number" inputmode="decimal" min="0" step="any" value="${line.confirmed ?? ""}" ${verify} onchange="editConferenceInvoiceLine('${code}',${index},'confirmed',this.value)"></label></div>
      <label class="conference-missing"><input data-invoice-missing="${index}" type="checkbox" ${verify} ${line.confirmed === 0 ? "checked" : ""} onchange="editConferenceInvoiceLine('${code}',${index},'confirmed',this.checked?'0':'')"> Faltou nesta NF</label>
      <small class="invoice-quantity-feedback" data-invoice-feedback="${index}">${quantityDifferenceText(line)}</small>
      ${globalEditor(row.code, line.number)}
      ${structural && line.pdf && invoiceSum(line.pdf.lines, "quantity") !== line.expected ? `<button type="button" class="btn" onclick="restoreDeclaredFromPdf('${code}',${index})">Repor quantidade do PDF</button>` : ""}
      ${structural && !line.pdf ? `<button type="button" class="btn" onclick="unlinkConferenceInvoice('${code}',${index})">Desvincular NF ${esc(line.number)}</button>` : ""}</div>` : "").join("")}` :
    `<label>Quantidade recebida<input type="number" inputmode="decimal" min="0" step="any" aria-label="Quantidade recebida ${code}" ${verify} value="${row.confirmed ?? ""}" onchange="conferenceSet('${code}',this.value)"></label>
    <label class="conference-missing"><input type="checkbox" ${verify} ${row.confirmed === 0 ? "checked" : ""} onchange="conferenceMissing('${code}',this.checked)"> Faltou</label>${globalEditor(row.code)}`;
  return `<div class="conference-inputs">${allocation}${structural && outstanding.length && conferenceDraft.mode === "mixed" ?
    `<details class="conference-item-links" data-conference-details="invoice"><summary>Vincular NF ao item</summary><form class="invoice-inline" onsubmit="linkConferenceInvoice(event,'${code}')">
      <label>Nota fiscal<select name="invoice" required>${conferenceInvoiceOptions(outstanding)}</select></label>
      <label>Quantidade declarada na NF<input name="expected" type="number" min="0" step="any" inputmode="decimal" required value="${!lines.length ? row.requested ?? "" : ""}"></label>
      <button type="submit" class="btn">Vincular NF</button></form></details>` : ""}</div>`;
}
function conferenceInvoiceTotal(row) {
  return `${fmt(row.confirmed)} recebidos no total · ${row.invoiceLines.filter((line) => line.confirmed !== null).length}/${row.invoiceLines.length} notas conferidas`;
}
function quantityDifferenceText(line) {
  if (line.confirmed === null) return "";
  const difference = Number((line.expected - line.confirmed).toFixed(6));
  return difference > 0 ? `Faltam ${preciseQty.format(difference)} nesta NF` : difference < 0 ?
    `Sobram ${preciseQty.format(-difference)} nesta NF` : "Quantidade conferida";
}
function conferenceInvoiceMismatch(row) {
  const expected = invoiceSum(row.invoiceLines ?? [], "expected");
  return conferenceDraft.mode === "mixed" && !row.invoiceOnly && row.requested !== null && expected !== row.requested ?
    `Espelho solicita ${fmt(row.requested)} · Notas declaram ${fmt(expected)}` : "";
}
let conferenceInvoiceMaterial = "";
let invoicePdfPreview = [], invoicePdfErrors = [], invoicePdfStatus = "", invoicePdfBusy = false;
const preciseQty = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 6 });
function invoicePdfPanel() {
  if ((!conferenceDraft && conferenceMode !== "invoice") || conferenceBlockReason(conferenceDraft) || conferenceLocked()) return "";
  const preview = invoicePdfPreview;
  const codeCount = new Set(preview.flatMap((note) => note.items.map((item) => item.code))).size;
  return `<section class="conference-invoices invoice-pdf-panel" aria-label="Ler PDFs de notas fiscais">
    <label class="stock-file-action native-upload">${stockFileLabel("pdf", "Carregar PDFs das notas", "Selecione uma ou várias transferências CATE687")}
      <input id="invoice-pdf-file" type="file" aria-label="Carregar PDFs das notas" multiple accept="application/pdf,.pdf" onchange="readInvoicePdf(this)" ${invoicePdfBusy ? "disabled" : ""}></label>
    <p id="invoice-pdf-status" role="status">${esc(invoicePdfStatus)}</p>
    ${invoicePdfErrors.length ? `<ul class="invoice-pdf-items">${invoicePdfErrors.map((error) => `<li>${esc(error)}</li>`).join("")}</ul>` : ""}
    ${preview.length ? `<div id="invoice-pdf-preview"><strong>${preview.length} NF(s) selecionada(s) · ${codeCount} códigos na checklist</strong>
      ${!conferenceDraft ? `<div class="formgrid"><label>Data de recebimento<input id="invoice-pdf-day" type="date" value="${day()}" max="${day()}"></label>
        <label>Identificador da conferência<input id="invoice-pdf-event" value="nf-${esc(preview[0].reference)}" maxlength="40"></label></div>` : ""}
      ${preview.map((note, index) => `<section class="invoice-pdf-document"><strong>NF ${esc(note.reference)} · ${note.pages} página(s) · ${note.lineCount} linhas · ${note.items.length} códigos</strong>
      <p>Emissão da nota ${time(note.issuedAt)} · Controle ${esc(note.control)}</p>
      ${note.seen ? `<p role="note">Esta NF aparece na manobra ${esc(note.seen.event || "principal")} de ${br(note.seen.day)}. Revise o histórico antes de incluir.</p>` : ""}
      <details><summary>Revisar materiais e quantidades declaradas · NF ${esc(note.reference)}</summary><ul class="invoice-pdf-items">
      ${note.items.map((item) => `<li><strong>${esc(item.code)} · ${esc(map.get(item.code)?.name || item.name)}</strong>
        <small>${preciseQty.format(item.quantity)} ${esc(item.unit)}${item.lines.length > 1 ? ` · ${item.lines.map(({ quantity }) => preciseQty.format(quantity)).join(" + ")} na nota` : ""}${map.has(item.code) ? "" : " · Código ainda sem cadastro"}</small></li>`).join("")}</ul></details>
      <button type="button" class="btn" onclick="removeInvoicePdf(${index})">Remover NF ${esc(note.reference)} da prévia</button></section>`).join("")}
      <div class="actions"><button type="button" class="btn primary" onclick="applyInvoicePdf()" ${invoicePdfBusy ? "disabled" : ""}>${conferenceDraft ? "Incluir notas na conferência" : "Abrir checklist das notas"}</button>
      <button type="button" class="btn" onclick="clearInvoicePdf()">Cancelar prévia</button></div></div>` : ""}
  </section>`;
}
function setInvoicePdfStatus(message) {
  invoicePdfStatus = message;
  if ($("invoice-pdf-status")) $("invoice-pdf-status").textContent = message;
}
function clearInvoicePdf() {
  invoicePdfPreview = [];
  invoicePdfErrors = [];
  invoicePdfStatus = "";
  render();
}
function removeInvoicePdf(index) {
  invoicePdfPreview.splice(index, 1);
  render();
}
async function readInvoicePdf(input) {
  const files = [...input.files];
  if (!files.length || invoicePdfBusy || conferenceLocked()) return;
  const origin = conferenceDraft;
  invoicePdfBusy = true;
  invoicePdfErrors = [];
  try {
    for (const [index, file] of files.entries()) {
      if (current !== "conference" || origin !== conferenceDraft) return;
      setInvoicePdfStatus(`Conferindo PDF ${index + 1} de ${files.length}…`);
      try {
        const response = await hsbFetch("/api/transfer-note-pdf", {
          method: "POST", headers: { "Content-Type": "application/pdf", "X-HSB-Request": "1" }, body: file, signal: AbortSignal.timeout(30000),
        });
        const note = await response.json().catch(() => ({}));
        if (!response.ok) throw Error(note.message || "Não foi possível ler a nota.");
        if (current !== "conference" || origin !== conferenceDraft) return;
        if (invoicePdfPreview.some((entry) => entry.reference === note.reference) || conferenceDraft?.notes?.includes(note.reference))
          throw Error(`NF ${note.reference} já selecionada nesta conferência.`);
        const identity = receiptPdfIdentity({ number: note.reference, pdf: note });
        if (activeReceipts().some((row) => row.invoiceLines?.some((line) => line.pdf?.digest === note.digest || receiptPdfIdentity(line) === identity)))
          throw Error(`NF ${note.reference} já registrada em uma conferência fechada. Consulte o histórico.`);
        const seen = activeReceipts().find((row) => row.invoiceLines?.some((line) => line.number === note.reference));
        invoicePdfPreview.push({ ...note, filename: file.name, seen: seen ? { day: seen.day, event: seen.event } : null });
      } catch (error) {
        invoicePdfErrors.push(`${file.name} · ${error.message}`);
      }
    }
    setInvoicePdfStatus(invoicePdfErrors.length ? `Confira os avisos. A checklist incluirá apenas as ${invoicePdfPreview.length} NFs listadas na prévia.` :
      `${invoicePdfPreview.length} NF(s) na prévia. Você pode adicionar mais arquivos ou abrir a checklist.`);
  } finally {
    invoicePdfBusy = false;
    input.value = "";
    if (current === "conference" && origin === conferenceDraft) render();
  }
}
function applyInvoicePdf() {
  const selected = invoicePdfPreview;
  if (!selected.length || invoicePdfBusy || conferenceLocked() || conferenceBlockReason(conferenceDraft)) return;
  const date = conferenceDraft?.date || $("invoice-pdf-day")?.value;
  const event = conferenceDraft ? conferenceEvent(conferenceDraft) : $("invoice-pdf-event")?.value.trim();
  if (!validDay(date) || !/^[A-Za-z0-9_-]{1,40}$/.test(event || "") || receiptBeforeReset(date) ||
      draftWasRegistered(date, event) || (!conferenceDraft && conferenceDrafts.some((row) => row.day === date && row.event === event)))
    return setInvoicePdfStatus("Escolha uma data válida e um identificador livre para a conferência.");
  const mode = !conferenceDraft || conferenceDraft.mode === "invoice" ? "invoice" : "mixed";
  const draft = conferenceDraft ? structuredClone(conferenceDraft) : { date, event, file: selected.length === 1 ? selected[0].filename : "Conferência por notas fiscais", notes: [], recs: [] };
  const existing = new Map(draft.recs.map((row) => [row.code, row]));
  const incidences = new Map();
  for (const note of selected) for (const item of note.items) incidences.set(item.code, (incidences.get(item.code) ?? 0) + 1);
  const counted = [...existing.values()].filter((row) => incidences.has(row.code) && !row.invoiceLines?.length && row.confirmed !== null);
  if (counted.length && !confirm(`${counted.length} materiais já foram contados no espelho. Quando houver várias NFs para o mesmo código, confira a distribuição por nota. Incluir as notas?`)) return;
  draft.mode = mode;
  const notes = [...(draft.notes ?? []), ...selected.map((note) => note.reference)];
  if (!validConferenceNotes(notes)) return setInvoicePdfStatus("A referência da nota está inválida ou a conferência atingiu o limite de notas.");
  draft.notes = notes;
  const noteSet = new Set(notes);
  for (const note of selected) for (const item of note.items) {
    const row = existing.get(item.code);
    const catalog = map.get(item.code);
    const target = row ?? { day: date, event, file: draft.file, code: item.code, name: catalog?.name || item.name, segment: catalog?.segment || "",
      unit: item.unit, saldo: null, loaded: null, location: "", ofr: "", index: "", conference: true, ...(mode === "mixed" && { invoiceOnly: true }) };
    const previousLines = target.invoiceLines ?? [];
    const prior = row && !previousLines.length ? row.confirmed : null;
    if (prior !== null && incidences.get(item.code) > 1) target.priorMirrorConfirmation = prior;
    target.invoiceLines = [...previousLines, { number: note.reference, expected: item.quantity, unit: item.unit,
      confirmed: incidences.get(item.code) === 1 ? prior : null,
      pdf: { digest: note.digest, control: note.control, issuedAt: note.issuedAt, itemCount: note.items.length, lineCount: note.lineCount, lines: item.lines } }];
    target.confirmed = invoiceReceived(target.invoiceLines);
    if (mode === "invoice" || target.invoiceOnly) target.requested = invoiceSum(target.invoiceLines, "expected");
    if (!validReceiptInvoices(target, mode, noteSet)) return setInvoicePdfStatus(`Não foi possível combinar a nota com o código ${item.code}. Confira as quantidades.`);
    if (!row) {
      draft.recs.push(target);
      existing.set(item.code, target);
    }
  }
  const documentIssue = conferenceDocumentIssue(draft.recs, selected.map((note) => note.reference));
  if (documentIssue) return setInvoicePdfStatus(documentIssue.message);
  if (draft.recs.length > 10000) return setInvoicePdfStatus("A checklist excederia 10 mil materiais.");
  conferenceDraft = conferenceDraft ? Object.assign(conferenceDraft, draft) : draft;
  receiptEvent = event;
  conferenceMode = mode;
  conferenceInvoiceFilter = "";
  conferenceStatusFilter = conferenceFilter = "todos";
  conferenceQuery = "";
  invoicePdfPreview = [];
  invoicePdfErrors = [];
  invoicePdfStatus = "";
  conferenceStore();
  conferenceMessage(`${selected.length} NF(s) incluída(s). Confira o que chegou em cada código e nota.`);
  render();
}
function setConferenceMode(mode) {
  if (conferenceDraft || conferenceLocked() || !Object.hasOwn(receivingModes, mode)) return;
  conferenceMode = mode;
  invoicePdfPreview = [];
  invoicePdfErrors = [];
  invoicePdfStatus = "";
  render();
}
function startInvoiceConference(event) {
  event.preventDefault();
  if (conferenceDraft || conferenceLocked()) return;
  const date = $("conference-invoice-day").value;
  const origin = $("receipt-event").value.trim() || "principal";
  if (!validDay(date) || !/^[A-Za-z0-9_-]{1,40}$/.test(origin)) return conferenceMessage("Confira a data e o identificador desta manobra.");
  if (receiptBeforeReset(date) || draftWasRegistered(date, origin) || conferenceDrafts.some((row) => row.day === date && row.event === origin)) {
    return conferenceMessage("Já existe uma manobra com essa referência, ou a data é anterior à base atual. Confira o histórico e os rascunhos.");
  }
  conferenceDraft = { date, event: origin, file: "Conferência por nota fiscal", mode: "invoice", notes: [], recs: [] };
  conferenceInvoiceFilter = conferenceQuery = "";
  conferenceFilter = conferenceStatusFilter = "todos";
  conferenceStore();
  conferenceMessage("Digite a primeira NF e adicione os materiais dela.");
  render();
}
async function detachConferenceDraft() {
  if (!conferenceDraft || conferenceLoading || conferenceLocked() || conferenceBlockReason(conferenceDraft)) return;
  if (!(await persistConferenceDraft())) return;
  conferenceDraft = null;
  conferenceStore(false);
  conferenceMode = "mirror";
  conferenceInvoiceFilter = conferenceQuery = "";
  conferenceMessage("Rascunho guardado. Escolha a origem para abrir outra manobra.");
  render();
}
function enableConferenceInvoices() {
  if (conferenceLocked()) return;
  conferenceDraft.mode = "mixed";
  conferenceDraft.notes = [];
  conferenceStore();
  conferenceRefresh();
}
function addConferenceInvoice(event) {
  event.preventDefault();
  if (conferenceLocked()) return;
  const number = invoiceReference($("conference-invoice-reference").value);
  const notes = [...(conferenceDraft.notes ?? []), number];
  if (!validConferenceNotes(notes)) return conferenceMessage("Digite uma referência de NF válida que ainda não esteja na lista.");
  conferenceDraft.notes = notes;
  conferenceStore();
  conferenceRefresh();
  $("conference-invoice-reference")?.focus();
  conferenceMessage(`NF ${number} adicionada.`);
}
function removeConferenceInvoice(index) {
  if (conferenceLocked()) return;
  const number = conferenceDraft.notes[index];
  if (!number || conferenceDraft.recs.some((row) => row.invoiceLines?.some((line) => line.number === number))) return;
  conferenceDraft.notes.splice(index, 1);
  if (conferenceInvoiceFilter === number) conferenceInvoiceFilter = "";
  conferenceStore();
  conferenceRefresh();
}
function saveInvoiceLines(row, lines) {
  const amount = invoiceSum(lines, "expected"), received = invoiceReceived(lines);
  if (!invoiceQuantity(amount) || (received !== null && !invoiceQuantity(received))) {
    conferenceMessage("A soma das notas excede a quantidade aceita.");
    return false;
  }
  row.invoiceLines = lines;
  row.confirmed = received;
  if (conferenceDraft.mode === "invoice" || row.invoiceOnly) row.requested = amount;
  return true;
}
function linkConferenceInvoice(event, code) {
  event.preventDefault();
  if (conferenceLocked()) return;
  const form = new FormData(event.target), number = form.get("invoice"), expected = asNum(form.get("expected"));
  if (conferenceDraft.recs.some((entry) => entry.invoiceLines?.some((line) => line.number === number && line.pdf)))
    return conferenceMessage("Esta NF veio de PDF. Para corrigir os itens, retire a nota inteira e importe o documento certo.");
  const row = conferenceDraft.recs.find((item) => item.code === code);
  const lines = row?.invoiceLines ?? [];
  if (!row || !conferenceDraft.notes.includes(number) || lines.some((line) => line.number === number) || lines.length >= 100 || !invoiceQuantity(expected))
    return conferenceMessage("Selecione a NF e informe a quantidade declarada.");
  if (!lines.length && row.confirmed !== null && !confirm(`Vincular as ${fmt(row.confirmed)} unidades já conferidas à NF ${number}?`)) return;
  if (!saveInvoiceLines(row, [...lines, { number, expected, confirmed: lines.length ? null : row.confirmed }])) return;
  conferenceStore();
  conferenceRefresh();
}
function searchConferenceInvoiceMaterial(value) {
  const query = norm(value.trim());
  conferenceInvoiceMaterial = "";
  $("conference-invoice-chosen").textContent = "";
  $("conference-invoice-add-item").disabled = true;
  const found = query ? state.items.filter((item) => item.code.startsWith(query) || norm(item.name).includes(query))
    .sort((a, b) => Number(b.code === query) - Number(a.code === query)).slice(0, 8) : [];
  $("conference-invoice-results").innerHTML = found.map((item) => `<button type="button" class="btn" onclick="chooseConferenceInvoiceMaterial('${esc(item.code)}')">${esc(item.code)} · ${esc(item.name)}</button>`).join("");
}
function chooseConferenceInvoiceMaterial(code) {
  const item = map.get(code);
  if (!item) return;
  conferenceInvoiceMaterial = code;
  $("conference-invoice-material").value = code;
  $("conference-invoice-results").replaceChildren();
  $("conference-invoice-chosen").textContent = code + " · " + item.name;
  $("conference-invoice-add-item").disabled = false;
}
function addConferenceInvoiceItem(event) {
  event.preventDefault();
  if (conferenceLocked()) return;
  const item = map.get(conferenceInvoiceMaterial), form = new FormData(event.target);
  const number = form.get("invoice"), expected = asNum(form.get("expected"));
  if (conferenceDraft.recs.some((row) => row.invoiceLines?.some((line) => line.number === number && line.pdf)))
    return conferenceMessage("Esta NF veio de PDF. Para corrigir os itens, retire a nota inteira e importe o documento certo.");
  if (!item || !conferenceDraft.notes.includes(number) || !invoiceQuantity(expected)) return conferenceMessage("Escolha o material, a NF e a quantidade declarada.");
  const existing = conferenceDraft.recs.find((row) => row.code === item.code);
  const row = existing ?? { day: conferenceDraft.date, event: conferenceEvent(conferenceDraft), file: conferenceDraft.file, code: item.code,
    name: item.name, segment: item.segment || "", location: "", unit: "", ofr: "", index: "", saldo: null, loaded: null, conference: true,
    ...(conferenceDraft.mode === "mixed" ? { invoiceOnly: true } : {}) };
  const lines = row.invoiceLines ?? [];
  if (lines.some((line) => line.number === number)) return conferenceMessage("Este material já está nessa NF. Edite a linha existente.");
  const prior = !lines.length ? row.confirmed ?? null : null;
  if (prior !== null && !confirm(`Vincular as ${fmt(prior)} unidades já conferidas à NF ${number}?`)) return;
  if (lines.length >= 100 || !saveInvoiceLines(row, [...lines, { number, expected, confirmed: prior }])) return;
  if (!existing) conferenceDraft.recs.push(row);
  conferenceInvoiceFilter = number;
  conferenceStore();
  conferenceRefresh();
  $("conference-content").querySelector("[data-invoice-item-picker]")?.setAttribute("open", "");
  conferenceMessage(`Material ${row.code} adicionado à NF ${number}.`);
}
function editConferenceInvoiceLine(code, index, field, value) {
  if (conferenceLocked()) return conferenceRefresh();
  const row = conferenceDraft.recs.find((item) => item.code === code);
  const line = row?.invoiceLines?.[index];
  if (line?.pdf && field === "expected") return conferenceRefresh();
  const amount = asNum(value);
  const pending = field === "confirmed" && value === "";
  if (!line || !["expected", "confirmed"].includes(field) || (!pending && !invoiceQuantity(amount))) {
    conferenceMessage("Informe uma quantidade válida, com até seis casas decimais.");
    return conferenceRefresh();
  }
  if (globalConferenceMode) {
    if (field === "confirmed") void saveGlobalLine(code, line.number, line.confirmed, pending ? null : amount);
    return;
  }
  if (!saveInvoiceLines(row, row.invoiceLines.map((item, i) => i === index ? { ...item, [field]: pending ? null : amount } : item))) return conferenceRefresh();
  conferenceStore();
  conferenceUpdateProgress(code);
}
function restoreDeclaredFromPdf(code, index) {
  if (globalConferenceMode || conferenceLocked()) return;
  const row = conferenceDraft.recs.find((entry) => entry.code === code);
  const line = row?.invoiceLines?.[index];
  if (!line?.pdf || !confirm(`Repor a quantidade original da NF ${line.number} para o código ${code}?`)) return;
  const lines = row.invoiceLines.map((entry, position) =>
    position === index ? { ...line, expected: invoiceSum(line.pdf.lines, "quantity") } : entry);
  if (!saveInvoiceLines(row, lines)) return;
  conferenceStore();
  conferenceRefresh();
}
function unlinkConferenceInvoice(code, index) {
  if (conferenceLocked()) return;
  const row = conferenceDraft.recs.find((item) => item.code === code);
  const line = row?.invoiceLines?.[index];
  if (!line || line.pdf || !confirm(`Desvincular o código ${code} da NF ${line.number}?`)) return;
  const lines = row.invoiceLines.filter((_, i) => i !== index);
  if (lines.length) saveInvoiceLines(row, lines);
  else if (conferenceDraft.mode === "invoice" || row.invoiceOnly) conferenceDraft.recs = conferenceDraft.recs.filter((item) => item !== row);
  else {
    delete row.invoiceLines;
    row.confirmed = line.confirmed;
  }
  conferenceStore();
  conferenceRefresh();
}
function removeConferencePdfNote(index) {
  if (globalConferenceMode || conferenceLocked()) return;
  const note = conferenceDraft?.notes?.[index];
  if (!note || !conferenceDraft.recs.some((row) => row.invoiceLines?.some((line) => line.number === note && line.pdf))) return;
  if (!confirm(`Retirar a NF ${note} e suas conferências? Materiais do espelho sem outra nota voltarão a pendente.`)) return;
  conferenceDraft.recs = conferenceDraft.recs.filter((row) => {
    if (!row.invoiceLines?.some((line) => line.number === note)) return true;
    const lines = row.invoiceLines.filter((line) => line.number !== note);
    if (lines.length) {
      saveInvoiceLines(row, lines);
      return true;
    }
    if (conferenceDraft.mode === "invoice" || row.invoiceOnly) return false;
    delete row.invoiceLines;
    delete row.priorMirrorConfirmation;
    row.confirmed = null;
    return true;
  });
  conferenceDraft.notes = conferenceDraft.notes.filter((number) => number !== note);
  if (conferenceInvoiceFilter === note) conferenceInvoiceFilter = "";
  conferenceStore();
  conferenceRefresh();
  conferenceMessage(`NF ${note} retirada da preparação.`);
}
function conferenceMaterialLinks(code) {
  if (!map.has(code)) return "";
  return `<details class="conference-item-links" data-conference-details="material"><summary>Opções do material</summary><div class="actions">
    <a class="btn operation-context-link" target="_top" href="${materialLink("item/" + code, { from: "conference" })}">Ver material</a>
    <a class="btn operation-context-link" target="_top" href="${materialLink("module/attention", { code, from: "conference" })}">Atenção</a>
    ${hasAccess("inventory.write") ? `<a class="btn operation-context-link" target="_top" href="${materialLink("module/stocktake", { code, from: "conference" })}">Contar no inventário</a>` : ""}
  </div></details>`;
}
function conferenceRefresh(keepFocus = false) {
  const container = $("conference-content");
  const field = container.querySelector(".conference-filter input[type=search]");
  const pos = field?.selectionStart;
  const documentsOpen = container.querySelector(".global-document-summary")?.open;
  const expanded = [...container.querySelectorAll(".conference-item-links[open]")]
    .map((item) => [item.closest("[data-conference-code]").dataset.conferenceCode, item.dataset.conferenceDetails]);
  container.innerHTML = conferenceRows();
  if (documentsOpen) container.querySelector(".global-document-summary")?.setAttribute("open", "");
  for (const [code, type] of expanded) {
    container.querySelector(`[data-conference-code="${CSS.escape(code)}"] [data-conference-details="${CSS.escape(type)}"]`)?.setAttribute("open", "");
  }
  if (keepFocus) {
    const next = container.querySelector(
      ".conference-filter input[type=search]",
    );
    next?.focus();
    if (pos != null) next?.setSelectionRange(pos, pos);
  }
}
function conferenceSet(code, value) {
  if (conferenceLocked()) return conferenceRefresh();
  const row = conferenceDraft.recs.find((r) => r.code === code);
  const n = value.trim() === "" ? null : asNum(value);
  if (
    value.trim() !== "" &&
    (!number(n) || n < 0 || n > Number.MAX_SAFE_INTEGER || (globalConferenceMode && !invoiceQuantity(n)))
  ) {
    toast("Informe quantidade válida, igual ou maior que zero.");
    conferenceRefresh();
    return;
  }
  if (globalConferenceMode) return void saveGlobalLine(code, null, row.confirmed, n);
  row.confirmed = n;
  conferenceStore();
  conferenceUpdateProgress(code);
}
function conferenceMissing(code, checked) {
  if (conferenceLocked()) return conferenceRefresh();
  const row = conferenceDraft.recs.find((r) => r.code === code);
  if (globalConferenceMode) return void saveGlobalLine(code, null, row.confirmed, checked ? 0 : null);
  if (checked) row.confirmed = 0;
  else if (row.confirmed === 0) row.confirmed = null;
  conferenceStore();
  conferenceUpdateProgress(code);
}
function conferenceUpdateProgress(code) {
  const current = $("conference-content");
  const done = conferenceDraft.recs.filter((item) => item.confirmed !== null).length;
  current.querySelector(".conference-summary").outerHTML = conferenceSummary(done, false);
  const finish = current.querySelector(".conference-end button");
  if (finish) finish.disabled = done !== conferenceDraft.recs.length;
  const row = current.querySelector(`[data-conference-code="${CSS.escape(code)}"]`);
  const item = conferenceDraft.recs.find((entry) => entry.code === code);
  if (!row || !item) return;
  if (!matchesConferenceStatus(item)) return conferenceRefresh();
  row.querySelector(".conference-item-status").textContent = conferenceStatusLabel(item);
  if (item.invoiceLines?.length) {
    row.querySelector("[data-invoice-total]").textContent = conferenceInvoiceTotal(item);
    const mismatch = row.querySelector("[data-invoice-mismatch]");
    mismatch.textContent = conferenceInvoiceMismatch(item);
    mismatch.hidden = !mismatch.textContent;
    for (const field of row.querySelectorAll("[data-invoice-received]")) field.value = item.invoiceLines[field.dataset.invoiceReceived].confirmed ?? "";
    for (const field of row.querySelectorAll("[data-invoice-missing]")) field.checked = item.invoiceLines[field.dataset.invoiceMissing].confirmed === 0;
    for (const field of row.querySelectorAll("[data-invoice-feedback]")) field.textContent = quantityDifferenceText(item.invoiceLines[field.dataset.invoiceFeedback]);
    return;
  }
  row.querySelector("input[type=checkbox]").checked = item.confirmed === 0;
  row.querySelector("input[type=number]").value = item.confirmed ?? "";
}
async function conferenceLoad(input) {
  const file = input.files[0];
  if (!file || conferenceLoading || conferenceLocked()) return;
  conferenceLoading = true;
  conferenceMessage("Lendo a planilha…");
  try {
    const event = $("receipt-event").value.trim() || "principal";
    const data = await readManobra(file, event, true, true);
    conferenceConfirmationColumn(data);
    delete data.parts;
    await refreshMirrorAttention();
    if (current !== "conference") return;
    if (conferenceDraft && !conferenceBlockReason(conferenceDraft)) {
      if (conferenceDraft.date === data.date && conferenceEvent(conferenceDraft) === event)
        throw Error("Já existe uma checklist aberta com este identificador. Retome-a ou use outro identificador para outra entrega.");
      if (!confirm("Guardar a checklist atual na sua conta e abrir este espelho?")) return;
      if (!(await persistConferenceDraft())) throw Error("O rascunho atual precisa ser salvo antes de trocar de espelho.");
    }
    if (!conferenceBlockReason(data) && conferenceDrafts.some((row) => row.day === data.date && row.event === event))
      throw Error("Há um rascunho para esta manobra. Retome-o abaixo ou escolha outro identificador.");
    data.recs = data.recs.map((r) => ({ ...r, confirmed: null, conference: true }));
    data.mode = conferenceMode === "mixed" || conferenceDraft?.mode === "mixed" ? "mixed" : "mirror";
    data.notes = [];
    let originalPending = false;
    if (!conferenceBlockReason(data)) {
      conferenceMessage("Guardando o espelho original para gerar a planilha…");
      try {
        const digest = await archiveConferenceWorkbook(file);
        for (const row of data.recs) row.workbook = digest;
      } catch {
        keepConferenceWorkbook(data, file);
        originalPending = true;
      }
    }
    if (current !== "conference") return;
    conferenceDraft = data;
    conferenceVisibleLimit = conferencePageSize;
    conferenceInvoiceFilter = "";
    conferenceStore();
    conferenceFilter = "todos";
    conferenceStatusFilter = "todos";
    conferenceQuery = "";
    render();
    const unknown = data.unknown ? ` ${data.unknown} códigos sem cadastro. Quantidades positivas nesses códigos precisam de cadastro antes de concluir.` : "";
    conferenceMessage(conferenceBlockReason(data) || ("Checklist pronta. Informe a quantidade recebida ou marque Faltou." +
      (originalPending ? " A cópia original ficou disponível nesta aba para gerar a planilha." : "") + unknown));
  } catch (e) {
    conferenceMessage("Não foi possível ler a planilha. " + e.message);
  } finally {
    conferenceLoading = false;
    input.value = "";
  }
}
let conferenceSaving = false, conferenceFinishPending = null;
const conferenceFinishKey = conferenceKey + ":finish";
try { conferenceFinishPending = JSON.parse(sessionStorage.getItem(conferenceFinishKey) || "null"); } catch {}
function setConferenceFinishPending(payload) {
  conferenceFinishPending = payload;
  try {
    if (payload) sessionStorage.setItem(conferenceFinishKey, JSON.stringify(payload));
    else sessionStorage.removeItem(conferenceFinishKey);
  } catch {}
}
async function sendConferenceFinish(payload) {
  const response = await hsbFetch("/api/conference-finish", {
    method: "POST", headers: { "Content-Type": "application/json", "X-HSB-Request": "1" },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(Error(result.message || "O servidor não confirmou o fechamento."), { status: response.status, codes: result.codes });
  if (result.day !== payload.day || result.event !== payload.event || !Number.isSafeInteger(result.revision))
    throw Error("O servidor ainda não confirmou esta manobra.");
  return result;
}
async function confirmConferenceFinish(payload) {
  let result;
  try { result = await sendConferenceFinish(payload); }
  catch (error) {
    if (error.status && error.status < 500) throw error;
    result = await sendConferenceFinish(payload);
  }
  setConferenceFinishPending(null);
  if (payload.globalId) {
    globalSession = null;
    if (window.parent !== window) window.parent.postMessage({ type: "cyara:global-finished" }, location.origin);
  }
  if (conferenceDraft?.date === result.day && conferenceEvent(conferenceDraft) === result.event) {
    conferenceDraft = null;
    conferenceStore();
  }
  if (window.parent !== window) window.parent.postMessage({ type: "cyara:state-saved", updatedAt: result.updatedAt }, location.origin);
  await reloadOperationalState();
  conferenceReportRef = JSON.stringify([result.day, result.event, result.updatedAt]);
  setConferenceCloudMessage("");
  conferenceMessage("Conferência salva. Gere a planilha preenchida no resultado abaixo.");
  toast("Conferência salva e confirmada pelo servidor.");
}
async function conferenceFinish() {
  if (conferenceSaving || conferenceLoading || conferenceTransferPending || failed || dirty) return;
  if (globalConferenceMode && (!canManageGlobal() || globalPending || (!globalSession && !conferenceFinishPending))) return;
  let payload = conferenceFinishPending;
  if (!payload && (invoicePdfBusy || invoicePdfPreview.length)) {
    return conferenceMessage("Revise e inclua ou descarte os PDFs pendentes antes de finalizar.");
  }
  if (!payload && (!conferenceDraft?.recs.length || conferenceDraft.recs.some((row) => row.confirmed === null))) {
    conferenceMessage("Confira todos os itens antes de finalizar.");
    return;
  }
  if (!payload && conferenceBlockReason(conferenceDraft)) {
    conferenceMessage(conferenceBlockReason(conferenceDraft));
    return;
  }
  conferenceSaving = true;
  try {
    if (!payload) {
      const draft = conferenceDraft;
      const { recs } = draft;
      const issue = conferenceDocumentIssue(recs, draft.notes ?? []);
      if (issue) return conferenceMessage(issue.message);
      if (conferenceNeedsWorkbook(draft)) {
        const original = retainedConferenceWorkbook?.date === draft.date &&
          retainedConferenceWorkbook.event === conferenceEvent(draft) ? retainedConferenceWorkbook.file : null;
        if (!original || globalConferenceMode) return conferenceMessage("Reanexe o espelho original antes de finalizar.");
        conferenceMessage("Guardando o espelho original…");
        await attachHandoffWorkbook(original, draft);
      }
      const { shortages, overages, mirror } = reconcileConference(recs.map((row) => ({ ...row, receivingMode: draft.mode })));
      const detail = `${recs.length} materiais conferidos · ${shortages.length} linhas de NF com falta · ${overages.length} com sobra · ${mirror.length} divergências no espelho.`;
      if (!confirm(`Finalizar esta manobra?\n\n${detail}\n\nO recebido será somado ao físico. As faltas por NF ficarão disponíveis para revisão de estorno.`)) return;
      const afterCounts = recs.filter((row) => row.confirmed > 0 && row.day === day() && physicalCountDay(map.get(row.code)) === row.day)
        .map((row) => ({ code: row.code, at: map.get(row.code).ft ?? null }));
      if (afterCounts.length && !confirm(`${afterCounts.length} itens tiveram contagem física hoje. Confirme se chegaram depois da contagem e ainda não entraram no físico.`)) return;
      const attentionReviewed = await reviewMirrorAttention(recs);
      if (!attentionReviewed || current !== "conference" || draft !== conferenceDraft) return;
      if ((!globalConferenceMode && !(await persistConferenceDraft(draft))) || !draft.cloudVersion || draft.cloudDirty) {
        conferenceMessage("Sincronize a checklist da sua conta antes de finalizar.");
        return;
      }
      payload = { key: crypto.randomUUID(), day: draft.date, event: conferenceEvent(draft), version: draft.cloudVersion, attentionReviewed, afterCounts,
        returnWorkbook: true,
        ...(globalConferenceMode ? { globalId: globalSession.id } : {}) };
      setConferenceFinishPending(payload);
    }
    conferenceMessage("Confirmando o fechamento no servidor…");
    if (current === "conference") render();
    await confirmConferenceFinish(payload);
  } catch (error) {
    if (!conferenceFinishPending && payload) {
      conferenceMessage("Fechamento confirmado. Atualize para abrir o resultado.");
    } else if ([409, 422].includes(error.status)) {
      setConferenceFinishPending(null);
      await reloadOperationalState().catch(() => {});
      const details = error.codes?.length ? ` Códigos ${error.codes.slice(0, 8).join(", ")}.` : "";
      conferenceMessage(error.message + details);
      if (globalConferenceMode) await refreshGlobalConference(true);
    } else {
      conferenceMessage(payload ? "A confirmação ainda não chegou. Use Verificar fechamento para consultar o mesmo envio." : error.message);
    }
  } finally {
    conferenceSaving = false;
    if (current === "conference") render();
  }
}
function conferenceMessage(message) {
  conferenceStatus = message;
  if ($("conference-status")) $("conference-status").textContent = message;
}
let conferenceReportRef = "";
const conferenceReportKey = (report) => JSON.stringify([report.date, report.event, report.recs[0]?.loaded]);
function savedConferences() {
  const receipts = (dirty || failed ? lastConfirmed : state).receipts;
  const reports = new Map();
  for (const row of receipts) {
    if (!row.conference || !row.loaded) continue;
    const event = row.event || "principal";
    const key = JSON.stringify([row.day, event, row.loaded]);
    if (!reports.has(key)) reports.set(key, { date: row.day, file: row.file, event, mode: row.receivingMode, notes: [], recs: [], saved: true });
    const report = reports.get(key);
    if (row.conferenceNotes?.length) report.notes = row.conferenceNotes;
    if (row.conferenceHandoff) report.handoff = row.conferenceHandoff;
    report.recs.push(row);
  }
  return [...reports.values()].sort((a, b) => b.recs[0].loaded.localeCompare(a.recs[0].loaded));
}
function latestConference() {
  return savedConferences()[0];
}
function chosenConference() {
  return conferenceReportRef ? savedConferences().find((item) => conferenceReportKey(item) === conferenceReportRef) : latestConference();
}
function conferenceReport() {
  const reports = savedConferences();
  if (!reports.length) return "";
  const selected = conferenceReportRef ? reports.findIndex((report) => conferenceReportKey(report) === conferenceReportRef) : 0;
  const report = reports[selected];
  const selector = `<label>Manobra concluída<select aria-label="Manobra concluída" onchange="selectConferenceReport(Number(this.value))">
    ${!report ? '<option value="" selected disabled>Escolha uma manobra</option>' : ""}
    ${reports.map((item, index) => `<option value="${index}" ${selected === index ? "selected" : ""}>${br(item.date)} · ${esc(item.event)} · ${time(item.recs[0].loaded)}</option>`).join("")}
  </select></label>`;
  if (!report) return `<section class="panel conference-report"><h2>Resultado da conferência</h2>${selector}<p>A manobra solicitada está indisponível. Escolha no histórico.</p></section>`;
  const total = report.recs.length;
  const missing = report.recs.filter((row) => row.confirmed === 0).length;
  const partial = report.recs.filter((row) => row.confirmed > 0 && conferenceVariances(row, "").short).length;
  const excess = report.recs.filter((row) => conferenceVariances(row, "").over).length;
  const critical = getRows().filter((row) => row.critical).length;
  const { shortages, overages, mirror, unlinkedNotes } = reconcileConference(report.recs, report.notes);
  const canDownloadMirror = report.mode !== "invoice" && hasAccess("receipts.import");
  const basis = { system: "saldo sistêmico", physical: "saldo físico conferido",
    recent: "saldo mais recente disponível por material" }[state.settings.base];
  return `<section class="panel conference-report"><h2>${reports.length > 1 ? "Resultado da conferência" : "Resultado da última conferência"}</h2>${reports.length > 1 ? selector : ""}
    <p>${esc(report.file)} · ${br(report.date)} · ${esc(report.event)}${report.mode ? " · " + receivingModes[report.mode] : ""}</p>
    ${report.handoff ? `<p>Checklist transferida de ${esc(report.handoff.from)} para ${esc(report.handoff.to)} · ${time(report.handoff.at)}</p>` : ""}
    ${report.notes.length ? `<p>Notas registradas · ${report.notes.map((number) => "NF " + esc(number)).join(" · ")}</p>` : ""}
    <div class="conference-summary"><span><strong>${total}</strong> itens conferidos</span>
    <span><strong>${total - missing - partial}</strong> recebidos sem falta registrada</span>
    <span><strong>${partial}</strong> parciais</span><span><strong>${missing}</strong> faltaram</span>
    <span><strong>${excess}</strong> com sobra</span>
    <span><strong>${critical}</strong> críticos no estoque atual</span></div>
    <p>Base da lista crítica: ${basis}.</p>
    <div class="conference-delivery">
      <h3>Arquivos da manobra</h3>
      <p>${shortages.length} linhas com falta por NF · ${overages.length} com sobra · ${mirror.length} divergências no espelho</p>
      ${unlinkedNotes.length ? '<p class="attention-alert">Há NFs antigas sem vínculo com itens. Revise os documentos de origem.</p>' : ""}
      <div class="actions">
      ${canDownloadMirror ? '<button class="btn primary" id="conference-package" onclick="generateConferenceWorkbook(undefined, true)">Baixar pacote da manobra</button><button class="btn" id="conference-workbook-generate" onclick="generateConferenceWorkbook()">Gerar planilha preenchida</button>' : ""}
      <button class="btn ${canDownloadMirror ? "" : "primary"}" id="conference-reconciliation" onclick="downloadConferenceReconciliation()">Baixar relatório de faltas e estornos</button>
      </div>
      <p id="conference-reconciliation-status" role="status"></p>
    </div>
    <div class="actions">
    ${report.notes.length ? '<button class="btn" onclick="exportConferenceInvoices()">Baixar conferência por NF</button>' : ""}
    <button class="btn" onclick="openConferenceNS(${selected})">Revisar relatório NS</button>
    <button class="btn" onclick="openConferenceNS(${selected});emailCopy('body')">Copiar NS</button>
    <button class="btn" onclick="openConferenceNS(${selected});emailDownload()">Baixar NS</button>
    <button class="btn" onclick="openConferenceCritical()">Ver lista crítica</button></div>
    <p id="conference-workbook-status" role="status"></p>
    <label id="conference-workbook-pick" class="stock-file-action native-upload" hidden>
      ${stockFileLabel("sheet", "Selecionar espelho original", "Excel · mantém as abas e o modelo")}
      <input id="conference-workbook-file" aria-label="Selecionar espelho original" type="file" accept=".xlsx,.xlsm" onchange="generateConferenceWorkbook(this.files[0], conferenceBundleRequested);this.value=''">
    </label></section>`;
}
function selectConferenceReport(index) {
  const report = savedConferences()[index];
  if (!report) return;
  conferenceReportRef = conferenceReportKey(report);
  conferenceBundleRequested = false;
  document.querySelector(".conference-report").outerHTML = conferenceReport();
  document.querySelector(".conference-report select")?.focus();
}
function conferenceReconciliationName(report) {
  return `Cyara_Faltas_e_Estornos_${report.date}_${report.event}.xlsx`;
}
async function conferenceReconciliationFile(report) {
  const closed = report.recs[0].loaded;
  const query = new URLSearchParams({ day: report.date, event: report.event, closed });
  const response = await hsbFetch("/api/conference-report?" + query, { cache: "no-store", signal: AbortSignal.timeout(12000) });
  const reportData = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(reportData.message || "Não foi possível verificar o fechamento. Tente novamente.");
  if (reportData.day !== report.date || reportData.event !== report.event || reportData.closed !== closed)
    throw Error("O servidor devolveu uma referência diferente da manobra escolhida.");
  const { shortages, overages, mirror, unlinkedNotes } = reportData;
  const noteSheet = (name, rows, quantityLabel) => ({
    name, headers: ["Nota fiscal", "Código", "Descrição", "Unidade", "Declarado", "Recebido", quantityLabel,
      "Origem", "Controle do PDF", "Emissão da NF", "Páginas", "Linhas do PDF", "Revisão"],
    freezeCode: true, widths: [21,15,56,13,15,15,19,12,19,23,15,35,50],
    rows: rows.map((row) => [row.note, row.code, row.name, row.unit, row.declared, row.received, row.quantity,
      row.origin, row.control, row.issuedAt ? time(row.issuedAt) : null, row.pages.join(", "),
      row.sourceLines.map(({ ordinal, page, quantity }) => `${ordinal ? "Linha " + ordinal + " · " : ""}Pág. ${page}: ${preciseQty.format(quantity)}`).join(" | "),
      row.sourceLines.length > 1 ? "Código repetido no PDF. Identifique a linha fiscal no original." :
        row.origin === "Manual" ? "Confira a referência e a unidade na NF original." : ""]),
  });
  return makeXlsx([
    noteSheet("Estornos por NF", shortages, "Qtde. a estornar"),
    { name: "Divergências do espelho", headers: ["Código", "Descrição", "Unidade", "Solicitado", "Recebido", "Faltou", "Sobrou", "NF vinculada"],
      freezeCode: true, widths: [15,56,14,15,15,15,15,28],
      rows: mirror.map((row) => [row.code, row.name, row.unit, row.requested, row.received, Math.max(0, row.difference),
        Math.max(0, -row.difference), row.notes.join(", ") || "Sem NF vinculada"]) },
    noteSheet("Sobras por NF", overages, "Qtde. excedente"),
    { name: "Fechamento", headers: ["Campo", "Valor"], widths: [37,68], rows: [
      ["Data da manobra", br(report.date)], ["Referência", report.event], ["Fechamento (horário de Brasília)", time(closed)],
      ["Estornos por NF", shortages.length], ["Sobras por NF", overages.length], ["Divergências do espelho", mirror.length],
      ["NFs sem item vinculado", unlinkedNotes.join(", ") || "Nenhuma"],
      ["Escopo do estorno", "Somente faltas vinculadas a uma NF. Revise antes de lançar no sistema fiscal."],
    ] },
  ]);
}
async function downloadConferenceReconciliation() {
  const report = chosenConference();
  const button = $("conference-reconciliation"), status = $("conference-reconciliation-status");
  if (!report || !button || button.disabled) return;
  button.disabled = true;
  status.textContent = "Consultando o fechamento gravado…";
  try {
    download(await conferenceReconciliationFile(report), conferenceReconciliationName(report));
    status.textContent = "Relatório baixado. Revise a aba Estornos por NF antes de lançar.";
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}
function exportConferenceInvoices() {
  const report = chosenConference();
  if (!report?.notes.length) return;
  const rows = report.notes.flatMap((number) => {
    const items = report.recs.flatMap((row) => (row.invoiceLines ?? []).filter((line) => line.number === number)
      .map((line) => [number, row.code, row.name, line.expected, line.confirmed,
        Number((line.confirmed - line.expected).toFixed(6)), line.confirmed < line.expected ? "Falta" : line.confirmed > line.expected ? "Sobra" : "Conferido",
        line.pdf?.control, line.pdf ? time(line.pdf.issuedAt) : null,
        line.pdf?.lines.map(({ page, quantity }) => `Pág. ${page}: ${preciseQty.format(quantity)}`).join(" · ")]));
    return items.length ? items : [[number, null, null, null, null, null, "Sem item vinculado", null, null, null]];
  });
  writeXlsx([{ name: "Conferência por NF", headers: ["Nota fiscal", "Código", "Descrição", "Declarado", "Recebido", "Diferença", "Situação", "Controle do PDF", "Emissão da NF", "Linhas no PDF"],
    rows, widths: [24, 15, 55, 16, 16, 16, 24, 18, 25, 38], statusColumn: 6 }], `Cyara_Notas_${report.date}_${report.event}`);
}
let retainedConferenceWorkbook = null;
function keepConferenceWorkbook(draft, file) {
  retainedConferenceWorkbook = { date: draft.date, event: conferenceEvent(draft), file };
}
async function archiveConferenceWorkbook(file) {
  const response = await hsbFetch("/api/conference-workbooks", {
    method: "POST", headers: { "Content-Type": "application/octet-stream", "X-HSB-Request": "1" },
    body: file, signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) throw Error("Não foi possível guardar o espelho original.");
  return (await response.json()).digest;
}
const conferenceNeedsWorkbook = (draft) => draft.mode !== "invoice" && draft.recs.some((row) => !row.invoiceOnly && !row.workbook);
function conferenceWorkbookMatches(source, date, rows) {
  return source.date === date && rows.size === source.recs.length && source.recs.every((row) => {
    const original = rows.get(row.code);
    return original && ["name", "requested", "segment", "location", "unit"].every((field) => row[field] === original[field]);
  });
}
async function attachHandoffWorkbook(file, draft, verify = true) {
  if (verify) {
    const source = await readManobra(file, conferenceEvent(draft), true, true);
    conferenceConfirmationColumn(source);
    const rows = new Map(draft.recs.filter((row) => !row.invoiceOnly).map((row) => [row.code, row]));
    if (!conferenceWorkbookMatches(source, draft.date, rows)) throw Error("Selecione o espelho original desta checklist. A data ou os itens são diferentes.");
  }
  const digest = await archiveConferenceWorkbook(file);
  if (draft.recs.some((row) => row.workbook && row.workbook !== digest)) throw Error("O arquivo é diferente do espelho original guardado.");
  for (const row of draft.recs) if (!row.invoiceOnly) row.workbook = digest;
  if (draft === conferenceDraft) conferenceStore();
}
function setConferenceTransferStatus(message) {
  conferenceTransferStatus = message;
  if ($("conference-handoff-status")) $("conference-handoff-status").textContent = message;
}
async function loadConferenceColleagues(details) {
  if (!details.open || conferenceColleagues) return;
  const select = $("conference-handoff-recipient");
  if (!select) return;
  try {
    const response = await hsbFetch("/api/conference-colleagues", { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw Error();
    ({ users: conferenceColleagues } = await response.json());
    if (!select.isConnected) return;
    select.replaceChildren(new Option("Escolha a pessoa", ""), ...conferenceColleagues.map(({ id, name, cargo }) => new Option(`${name} · ${cargo}`, id)));
    select.disabled = !conferenceColleagues.length;
    $("conference-handoff-submit").disabled = !conferenceColleagues.length;
    if (!conferenceColleagues.length) setConferenceTransferStatus("Nenhum colega ativo tem acesso à conferência.");
  } catch {
    setConferenceTransferStatus("Não foi possível consultar a equipe. Reabra a seção quando tiver conexão.");
  }
}
function rememberConferenceTransfer(payload) {
  conferenceTransferPending = payload;
  try {
    if (payload) sessionStorage.setItem(conferenceTransferKey, JSON.stringify(payload));
    else sessionStorage.removeItem(conferenceTransferKey);
  } catch {}
}
async function transferConference(event) {
  event?.preventDefault();
  let payload = conferenceTransferPending;
  const draft = conferenceDraft;
  if (conferenceLoading || conferenceSaving || conferenceFinishPending || (!payload && (!draft || !event || conferenceBlockReason(draft)))) return;
  const button = event?.submitter ?? $("conference-handoff-verify");
  if (button) button.disabled = true;
  conferenceSaving = true;
  let redraw = false;
  try {
    if (!payload) {
      const { recipient, note, original } = event.currentTarget.elements;
      const target = recipient.value;
      const instructions = note.value.trim();
      const retained = retainedConferenceWorkbook;
      const local = retained?.date === draft.date && retained.event === conferenceEvent(draft) ? retained.file : null;
      if (conferenceNeedsWorkbook(draft)) {
        const file = original?.files[0] ?? local;
        if (!file) throw Error("Selecione o espelho original para transferir a checklist.");
        setConferenceTransferStatus("Guardando o espelho original…");
        await attachHandoffWorkbook(file, draft, file !== local);
      }
      if (!(await persistConferenceDraft(draft)) || !draft.cloudVersion || draft.cloudDirty)
        throw Error("A checklist ainda está pendente de sincronização. Tente novamente após restabelecer a conexão.");
      if (draft !== conferenceDraft || current !== "conference") return;
      payload = { key: crypto.randomUUID(), day: draft.date, event: conferenceEvent(draft), version: draft.cloudVersion,
        recipient: target, note: instructions };
      rememberConferenceTransfer(payload);
    }
    setConferenceTransferStatus("Confirmando a transferência com o servidor…");
    const response = await hsbFetch("/api/conference-handoffs", { method: "POST",
      headers: { "Content-Type": "application/json", "X-HSB-Request": "1" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(12000) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(Error(result.message || "O servidor não confirmou a transferência."), { status: response.status });
    if (result.day !== payload.day || result.event !== payload.event || !result.handoff?.to)
      throw Error("O servidor ainda não confirmou esta transferência.");
    rememberConferenceTransfer(null);
    if (conferenceDraft?.date === payload.day && conferenceEvent(conferenceDraft) === payload.event) {
      conferenceDraft = null;
      retainedConferenceWorkbook = null;
      conferenceStore(false);
    }
    conferenceDrafts = conferenceDrafts.filter((row) => row.day !== payload.day || row.event !== payload.event);
    setConferenceCloudMessage("");
    conferenceMessage(`Checklist transferida para ${result.handoff.to}.`);
    setConferenceTransferStatus("");
    redraw = true;
  } catch (error) {
    if ([409, 422].includes(error.status)) {
      rememberConferenceTransfer(null);
      redraw = !event;
    } else if (payload) {
      redraw = true;
    }
    setConferenceTransferStatus(conferenceTransferPending ? "A confirmação ainda não chegou. Use Verificar transferência para retomar o mesmo envio." : error.message);
  } finally {
    conferenceSaving = false;
    if (button?.isConnected) button.disabled = false;
    if (redraw && current === "conference") render();
  }
}
let conferenceBundleRequested = false;
async function generateConferenceWorkbook(file, bundle = false) {
  const report = chosenConference();
  const output = $("conference-workbook-status");
  const pick = $("conference-workbook-pick");
  const button = $("conference-workbook-generate");
  const packageButton = $("conference-package");
  if (!report || !output || !button || button.disabled) return;
  conferenceBundleRequested = bundle;
  button.disabled = true;
  if (packageButton) packageButton.disabled = true;
  let mirrorValidated = false;
  output.textContent = "Preparando a planilha preenchida…";
  try {
    const mirrorRows = report.recs.filter((row) => !row.invoiceOnly);
    const workbooks = new Set(mirrorRows.map((row) => row.workbook).filter(Boolean));
    if (workbooks.size > 1) throw Error("Esta conferência tem mais de um arquivo original associado. Confira o histórico antes de baixar.");
    const [workbook] = workbooks;
    if (!file && workbook) {
      const response = await hsbFetch("/api/conference-workbooks/" + workbook);
      if (response.ok) file = new File([await response.blob()], report.file);
    }
    const local = retainedConferenceWorkbook;
    if (!file && local?.date === report.date && local.event === report.event) file = local.file;
    if (!file) {
      pick.hidden = false;
      output.textContent = "Selecione o espelho original desta conferência para preencher a planilha.";
      return;
    }
    if (workbook) {
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      if (hex !== workbook) throw Error("Este arquivo é diferente do espelho original usado na conferência.");
    }
    const source = await readManobra(file, report.event, true, true);
    const rows = new Map(mirrorRows.map((row) => [row.code, row]));
    if (!conferenceWorkbookMatches(source, report.date, rows))
      throw Error("Este arquivo tem data ou itens diferentes da conferência. Selecione o espelho usado originalmente.");
    const filled = fillConferenceWorkbook(source, rows, file.name);
    const generated = await unzip(await filled.blob.arrayBuffer());
    const checkedSheet = xml(await generated(source.parts.target));
    const values = new Map(nodes(checkedSheet, "c").map((cell) => [cell.getAttribute("r"), first(cell, "v")?.textContent]));
    for (const [code, row] of rows) {
      const address = filled.column + source.parts.lines.get(code);
      const value = values.get(address);
      if (value == null || Number(value) !== row.confirmed)
        throw Error("A verificação do arquivo gerado falhou na célula " + address + ". A planilha não foi baixada.");
    }
    mirrorValidated = true;
    if (bundle) {
      output.textContent = "Conferindo o relatório de faltas com o servidor…";
      const reconciliation = await conferenceReconciliationFile(report);
      const stored = async (blob) => {
        const data = new Uint8Array(await blob.arrayBuffer());
        return { data, crc: crc32(data), method: 0, raw: data.length };
      };
      const files = new Map([[filled.name, await stored(filled.blob)], [conferenceReconciliationName(report), await stored(reconciliation)]]);
      download(zipStore(files, "application/zip"), `Cyara_Manobra_${report.date}_${report.event}.zip`);
    } else {
      download(filled.blob, filled.name);
    }
    pick.hidden = true;
    output.textContent = `${bundle ? "Pacote baixado. Espelho validado" : "Planilha gerada"} com ${mirrorRows.length} quantidades conferidas.${mirrorRows.length < report.recs.length ? " Itens exclusivos das notas estão na conferência por NF." : ""}`;
  } catch (error) {
    pick.hidden = mirrorValidated;
    output.textContent = error.message || "Não foi possível gerar a planilha.";
  } finally {
    button.disabled = false;
    if (packageButton) packageButton.disabled = false;
  }
}
function openConferenceCritical() {
  if (window.parent !== window && !adminConferencePrep) window.parent.location.hash = "module/critical";
  else navigate("critical");
}
function openConferenceNS(index = 0) {
  const report = savedConferences()[index];
  if (!report) return;
  navigate("email");
  emailPartial = true;
  emailPrepare(report);
}
function returnToConference() {
  const report = emailDraft?.saved ? conferenceReportKey(emailDraft) : "";
  if (window.parent !== window && !adminConferencePrep && !globalConferenceMode)
    window.parent.location.hash = "module/conference?" + new URLSearchParams({ report });
  else navigate("conference", { report });
}
function openConferenceFile() {
  if (!hasAccess("receipts.import")) return;
  if (current !== "conference") navigate("conference");
  $("conference-file")?.click();
}
function closeConsultedMirror() {
  if (!conferenceBlockReason(conferenceDraft)) return;
  conferenceDraft = null;
  conferenceFilter = "todos";
  conferenceStatusFilter = "todos";
  conferenceQuery = "";
  conferenceStatus = "";
  conferenceStore();
  render();
  $("conference-file")?.focus({ preventScroll: true });
}
function recoverSavedConference() {
  if (!conferenceDraft?.recs.length || dirty || failed) return;
  const receipts = new Map(activeReceipts().map((row) => [receiptIdentity(row), row]));
  const first = receipts.get(receiptIdentity(conferenceDraft.recs[0]));
  if (!first?.conference || !first.loaded) return;
  const saved = conferenceDraft.recs.every((row) => {
    const persisted = receipts.get(receiptIdentity(row));
    return row.confirmed !== null && persisted?.conference &&
      persisted.loaded === first.loaded && receiptKey(persisted) === receiptKey(row);
  });
  if (!saved) return;
  if (conferenceFinishPending?.day === conferenceDraft.date && conferenceFinishPending.event === conferenceEvent(conferenceDraft))
    setConferenceFinishPending(null);
  conferenceDraft = null;
  conferenceStore();
  conferenceStatus = "Esta conferência já foi salva. Você pode consultar o resultado abaixo.";
}
function stockFileIcon(kind) {
  const path = kind === "sheet"
    ? '<path d="M7 3h7l4 4v14H6V3z M14 3v5h4 M9 12h6 M9 16h6 M12 12v4"/>'
    : '<path d="M7 3h7l4 4v14H6V3z M14 3v5h4 M9 12h6 M9 16h4"/>';
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${path}</svg>`;
}
function stockFileLabel(kind, title, description) {
  return `<span class="stock-file-icon" aria-hidden="true">${stockFileIcon(kind)}</span>
    <span class="stock-file-copy"><strong>${title}</strong><small>${description}</small></span>
    <svg class="stock-file-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5m-5 5 5-5 5 5"/></svg>`;
}
function conferenceHandoffView(draft) {
  const options = conferenceColleagues ?? [];
  return `<details class="conference-handoff" ontoggle="loadConferenceColleagues(this)">
    <summary>Transferir checklist para um colega</summary>
    <form onsubmit="transferConference(event)">
      <p>O colega recebe os itens conferidos, as notas e o espelho. A checklist passa para a conta dele.</p>
      <label for="conference-handoff-recipient">Quem vai continuar</label>
      <select id="conference-handoff-recipient" name="recipient" required ${options.length ? "" : "disabled"}>
        <option value="">${conferenceColleagues ? "Escolha a pessoa" : "Carregando equipe…"}</option>
        ${options.map(({ id, name, cargo }) => `<option value="${esc(id)}">${esc(name)} · ${esc(cargo)}</option>`).join("")}</select>
      <label for="conference-handoff-note">Recado para o colega <span class="muted">(opcional)</span></label>
      <textarea id="conference-handoff-note" name="note" rows="2" maxlength="200"></textarea>
      ${conferenceNeedsWorkbook(draft) ? '<label>Espelho original <input name="original" type="file" accept=".xlsx,.xlsm"></label>' : ""}
      <button id="conference-handoff-submit" class="btn primary" type="submit" ${options.length ? "" : "disabled"}>Confirmar transferência</button>
    </form></details>`;
}
function conferenceView() {
  if (globalConferenceMode) return globalConferenceView();
  recoverSavedConference();
  const archiveNotice = conferenceBlockReason(conferenceDraft);
  const title = conferenceDraft?.cloudBlocked ? "Checklist atribuída a outro colega" :
    conferenceDraft && receiptBeforeReset(conferenceDraft.date) ? "Consulta de espelho antigo" : "Consulta de manobra já registrada";
  const manual = !conferenceDraft && conferenceMode === "invoice";
  return `<section class="panel conference-start${adminConferencePrep ? " global-prepare" : ""}">
    <h1 class="conference-title">${adminConferencePrep ? "Preparar manobra global" : "Arquivos do dia"}</h1>
    ${adminConferencePrep ? "<p>Carregue o espelho do dia e inclua os PDFs das notas. Revise os documentos e ative para liberar a checklist à equipe.</p>" : ""}
    ${!conferenceDraft ? `<div class="actions conference-modes" aria-label="Origem da conferência">${Object.entries(receivingModes)
      .map(([mode, label]) => `<button type="button" class="btn ${conferenceMode === mode ? "primary" : ""}" aria-pressed="${conferenceMode === mode}" onclick="setConferenceMode('${mode}')">${label}</button>`).join("")}</div>` : ""}
    <div class="conference-sources">
      ${manual ? `<form class="conference-invoices invoice-inline" onsubmit="startInvoiceConference(event)">
        <label>Data da manobra<input id="conference-invoice-day" type="date" required value="${day()}" max="${day()}"></label>
        <label>Identificador da manobra<input id="receipt-event" maxlength="40" value="${esc(receiptEvent)}" oninput="receiptEvent=this.value"></label>
        <button class="btn primary" type="submit">Abrir conferência por NF</button>
      </form>` : conferenceDraft?.mode !== "invoice" ? `<section aria-label="Saldo físico">
        <label class="stock-file-action conference-upload native-upload">
          ${stockFileLabel("sheet", conferenceDraft ? "Trocar espelho" : "Importar espelho do dia", conferenceMode === "mixed" ? "Excel · Vincule as NFs na checklist" : "Excel · Saldo físico")}
          <input id="conference-file" aria-label="${conferenceDraft ? "Trocar espelho" : "Importar espelho do dia"}" type="file" accept=".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel.sheet.macroEnabled.12" onchange="conferenceLoad(this)" ${conferenceLocked() ? "disabled" : ""}>
        </label>
      </section>` : ""}
      ${adminConferencePrep ? "" : stockPdfPanel(true)}
    </div>
    ${invoicePdfPanel()}
    ${archiveNotice ? `<strong>${title}</strong><button type="button" class="btn" onclick="closeConsultedMirror()">Fechar consulta</button>` : ""}
    <p id="conference-status" role="status" aria-live="polite">${esc(archiveNotice || conferenceStatus)}</p>
    ${conferenceDraft && !archiveNotice && !conferenceLocked() && conferenceNeedsWorkbook(conferenceDraft) ?
      '<label class="stock-file-action native-upload">Reanexar espelho original<input id="conference-restore-original" type="file" accept=".xlsx,.xlsm" onchange="reattachConferenceOriginal(this)"></label>' : ""}
    ${conferenceFinishPending ? `<p>Envio em verificação · ${br(conferenceFinishPending.day)} · ${esc(conferenceFinishPending.event)}</p>
      <button type="button" class="btn primary" onclick="conferenceFinish()" ${conferenceSaving ? "disabled" : ""}>Verificar fechamento</button>` : ""}
    ${conferenceTransferPending ? `<p>Transferência em verificação · ${br(conferenceTransferPending.day)} · ${esc(conferenceTransferPending.event)}</p>
      <button type="button" id="conference-handoff-verify" class="btn primary" onclick="transferConference()" ${conferenceSaving ? "disabled" : ""}>Verificar transferência</button>` : ""}
    ${!manual && conferenceDraft?.mode !== "invoice" ? `<details><summary>Outra manobra do mesmo dia</summary>
      <label for="receipt-event">Identificador da manobra</label>
      <input id="receipt-event" value="${esc(receiptEvent)}" oninput="receiptEvent=this.value" maxlength="40" pattern="[A-Za-z0-9_-]+">
      <button type="button" class="btn" onclick="suggestConferenceEvent()">Sugerir próximo identificador</button>
    </details>` : ""}
    <div id="conference-draft-picker" hidden><label>Rascunhos da sua conta
      <select id="conference-saved-drafts"></select></label>
      <div class="actions"><button type="button" class="btn" onclick="resumeConferenceDraft()">Retomar checklist</button>
      <button type="button" class="btn" onclick="removeConferenceDraft()">Excluir rascunho</button></div></div>
    <p id="conference-cloud-status" role="status">${esc(conferenceCloudMessage)}</p>
    ${conferenceDraft?.handoff ? `<div class="conference-handoff-reference"><strong>Checklist recebida de ${esc(conferenceDraft.handoff.from)}</strong>
      <small>${time(conferenceDraft.handoff.at)}</small>${conferenceDraft.handoff.note ? `<p>${esc(conferenceDraft.handoff.note)}</p>` : ""}</div>` : ""}
    ${conferenceDraft && !archiveNotice && !conferenceLocked() ? '<div class="actions"><button type="button" class="btn" onclick="persistConferenceDraft()">Salvar rascunho agora</button><button type="button" class="btn" onclick="detachConferenceDraft()">Guardar e abrir outra manobra</button></div>' : ""}
    ${adminConferencePrep && conferenceDraft?.recs.length && !archiveNotice ? `<div class="actions">
      <button class="btn primary" type="button" onclick="activatePreparedGlobal()" ${conferenceSaving || invoicePdfBusy || invoicePdfPreview.length ? "disabled" : ""}>Ativar manobra global</button></div>` : ""}
    ${!adminConferencePrep && conferenceDraft?.recs.length && window.hsbBoot.account?.user?.id && !archiveNotice && !conferenceLocked() ? conferenceHandoffView(conferenceDraft) : ""}
    <p id="conference-handoff-status" role="status">${esc(conferenceTransferStatus)}</p>
    ${failed ? '<button type="button" class="btn" onclick="location.reload()">Atualizar estoque e retomar conferência</button>' : ""}
    ${conferenceDraft && !archiveNotice ? adminConferencePrep ? "<h2>Revisar itens da checklist</h2>" : "<h2>Checklist de recebimento</h2><p>Informe a quantidade que chegou ou marque Faltou.</p>" : ""}
    <div id="conference-content">${conferenceRows()}</div></section>${adminConferencePrep ? "" : conferenceReport()}`;

}
async function reattachConferenceOriginal(input) {
  const file = input.files[0], draft = conferenceDraft;
  if (!draft || !file || conferenceLoading || conferenceLocked()) return;
  conferenceLoading = true;
  try {
    await attachHandoffWorkbook(file, draft);
    if (draft === conferenceDraft) render();
    conferenceMessage("Espelho original guardado.");
  } catch (error) {
    conferenceMessage(error.message);
  } finally {
    conferenceLoading = false;
    input.value = "";
  }
}
let globalSession = null, globalLoaded = false, globalReading = null, globalWriting = false;
let globalPending = null, globalSyncError = "";
const globalPendingKey = conferenceKey + ":line";
if (globalConferenceMode) {
  try { globalPending = JSON.parse(sessionStorage.getItem(globalPendingKey) || "null"); } catch {}
}
const canManageGlobal = () => window.hsbBoot.account.user?.isAdmin === true;
function globalEditor(code, note = "") {
  const editor = globalConferenceMode && conferenceDraft.lastEditors?.[code + "|" + note];
  return editor ? `<small class="global-editor">${esc(editor.name)} · ${time(editor.at)}</small>` : "";
}
function globalConferenceView() {
  const active = globalSession;
  return `<section class="panel conference-start global-conference">
    <div class="global-conference-head"><div><h1 class="conference-title">Manobra global</h1>
    ${active ? `<p><strong>${br(active.day)} · ${esc(active.event)}</strong><br>Publicada por ${esc(active.activatedBy)} · ${time(active.activatedAt)}</p>` :
      `<p>${globalLoaded ? "Aguardando a publicação de uma manobra pelo Admin." : "Consultando manobra ativa…"}</p>`}</div>
      <button type="button" class="btn" onclick="refreshGlobalConference(true)">Atualizar checklist</button></div>
    ${active ? `<p>${hasAccess("receipts.import") ? "Informe o recebido ou marque Faltou." : "Acompanhe o progresso da equipe."} ${canManageGlobal() ? "" : "O Admin finaliza a conferência."}</p>` : ""}
    <div class="actions">
      ${active && adminConferencePrep && canManageGlobal() ? '<button type="button" class="btn" onclick="withdrawGlobalConference()">Recolher para corrigir</button>' : ""}
      ${globalPending ? '<button id="global-retry" type="button" class="btn primary" onclick="saveGlobalLine()">Reenviar confirmação</button>' : ""}
      ${conferenceFinishPending && canManageGlobal() ? '<button type="button" class="btn primary" onclick="conferenceFinish()">Verificar fechamento</button>' : ""}</div>
    <p id="conference-status" role="status" aria-live="polite">${esc(conferenceStatus)}</p>
    <p id="global-sync-error" role="status">${esc(globalSyncError)}</p>
    <div id="conference-content">${conferenceRows()}</div>
  </section>${!active && globalLoaded ? conferenceReport() : ""}`;
}
function refreshGlobalConference(force = false) {
  if (current !== "conference" || !globalConferenceMode || (!force && (
    document.hidden || globalWriting || globalPending || conferenceSaving || conferenceFinishPending ||
    document.activeElement?.matches("#conference-content input:not([type=search]), #conference-content select")))) return;
  if (globalReading) return globalReading;
  const params = globalSession ? "?" + new URLSearchParams({
    id: globalSession.id, ...(!force && { version: globalSession.version }),
  }) : "";
  globalReading = (async () => {
    try {
      const response = await hsbFetch("/api/conference-global" + params, { cache: "no-store", signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw Error();
      globalSyncError = "";
      if ($("global-sync-error")) $("global-sync-error").textContent = "";
      if (response.status === 204) return;
      const { active, draft, previousStatus } = await response.json();
      if (!force && document.activeElement?.matches("#conference-content input:not([type=search]), #conference-content select")) return;
      const previous = globalSession;
      const initial = !globalLoaded;
      globalLoaded = true;
      globalSession = active;
      conferenceDraft = active ? { ...draft, cloudVersion: active.version } : null;
      if (active?.id !== previous?.id) {
        conferenceVisibleLimit = conferencePageSize;
        conferenceFilter = conferenceStatusFilter = "todos";
        conferenceQuery = conferenceParams.has("code") ? "cod:" + conferenceParams.get("code") : "";
        conferenceInvoiceFilter = "";
        if (!active && previous) {
          conferenceMessage(previousStatus === "withdrawn" ? "O Admin recolheu a manobra para corrigir os documentos." : "A manobra global foi encerrada.");
          await reloadOperationalState().catch(() => {});
        }
      }
      if (current !== "conference") return;
      if (initial || active?.id !== previous?.id) render();
      else if (active && (force || active.version !== previous.version))
        conferenceRefresh(document.activeElement?.matches("#conference-content input[type=search]"));
    } catch {
      globalSyncError = "Sem sincronização. Toque em Atualizar checklist para tentar novamente.";
      if ($("global-sync-error")) $("global-sync-error").textContent = globalSyncError;
    }
  })().finally(() => { globalReading = null; });
  return globalReading;
}
function setGlobalPending(payload) {
  globalPending = payload;
  try {
    if (payload) sessionStorage.setItem(globalPendingKey, JSON.stringify(payload));
    else sessionStorage.removeItem(globalPendingKey);
  } catch {}
}
async function withdrawGlobalConference() {
  const active = globalSession;
  if (!active || !adminConferencePrep || !canManageGlobal() || conferenceLocked() || globalPending || globalWriting) return;
  if (!confirm("Retirar a checklist da equipe e voltar para a preparação? O progresso fica salvo e o estoque permanece intacto.")) return;
  conferenceSaving = true;
  try {
    const { day, event } = await sendOperationalChange("/api/admin/conference-global/withdraw", { id: active.id, version: active.version });
    const draft = day + "|" + event;
    if (window.parent !== window) window.parent.postMessage({ type: "cyara:global-withdrawn", draft }, location.origin);
    else location.search = "?" + new URLSearchParams({ view: "conference", adminPrep: "1", draft });
  } catch (error) {
    await refreshGlobalConference(true);
    conferenceMessage(error.message);
  } finally {
    conferenceSaving = false;
  }
}
async function saveGlobalLine(code, note, before, confirmed) {
  if (!hasAccess("receipts.import") || conferenceSaving || conferenceFinishPending) return;
  if (globalWriting || (code && globalPending)) {
    conferenceMessage("Aguarde a confirmação da linha anterior.");
    return;
  }
  const payload = code && globalSession ? { id: globalSession.id, key: crypto.randomUUID(), code, note, before, confirmed } : globalPending;
  if (!payload) return;
  globalWriting = true;
  setGlobalPending(payload);
  conferenceMessage("Salvando confirmação…");
  try {
    if (globalReading) await globalReading;
    const response = await hsbFetch("/api/conference-global/lines", {
      method: "POST", headers: { "Content-Type": "application/json", "X-HSB-Request": "1" },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw Object.assign(Error(result.message || "Não foi possível confirmar esta linha."), { status: response.status });
    }
    setGlobalPending(null);
    conferenceMessage("Confirmação salva.");
    await refreshGlobalConference(true);
  } catch (error) {
    if (error.status && error.status < 500) {
      setGlobalPending(null);
      conferenceMessage(error.message);
      await refreshGlobalConference(true);
    } else {
      conferenceMessage("O servidor ainda não confirmou esta linha. Use Reenviar confirmação.");
    }
  } finally {
    globalWriting = false;
    if (current === "conference" && globalPending) render();
    else if (current === "conference" && $("global-retry")) $("global-retry").remove();
  }
}
async function activatePreparedGlobal() {
  const draft = conferenceDraft;
  if (!adminConferencePrep || !canManageGlobal() || !draft?.recs.length || conferenceLocked() ||
    conferenceLoading || invoicePdfBusy || invoicePdfPreview.length || conferenceBlockReason(draft)) return;
  const issue = conferenceDocumentIssue(draft.recs, draft.notes ?? []);
  if (issue) return conferenceMessage(issue.message);
  if (!confirm(`Ativar para toda a equipe? ${draft.recs.length} materiais · ${draft.notes?.length || 0} notas fiscais.`)) return;
  conferenceSaving = true;
  try {
    if (conferenceNeedsWorkbook(draft)) {
      const original = retainedConferenceWorkbook?.date === draft.date && retainedConferenceWorkbook.event === conferenceEvent(draft)
        ? retainedConferenceWorkbook.file : null;
      if (!original) throw Error("Selecione o espelho original antes de ativar.");
      await attachHandoffWorkbook(original, draft);
    }
    if (!(await persistConferenceDraft(draft)) || !draft.cloudVersion) throw Error("Salve o rascunho antes de ativar.");
    await sendOperationalChange("/api/admin/conference-global", {
      day: draft.date, event: conferenceEvent(draft), version: draft.cloudVersion,
    });
    conferenceDraft = null;
    conferenceStore(false);
    if (window.parent !== window) window.parent.postMessage({ type: "cyara:global-activated" }, location.origin);
    else location.search = "?view=conference&global=1&adminPrep=1";
  } catch (error) {
    conferenceMessage(error.message || "Não foi possível confirmar a ativação. Tente novamente.");
  } finally {
    conferenceSaving = false;
    if (current === "conference") render();
  }
}
function importView() {
  let p = pending;
  return (
    heading(
      "06 / Entrada de dados",
      "Espelho já conferido",
      "Use este fluxo se a coluna Confirmação já tiver as quantidades recebidas. Revise a prévia antes de gravar.",
      '<button class="btn" onclick="navigate(\'conference\')">Abrir checklist de conferência</button>',
    ) +
    `<div class="drop" id="drop"><h2>Carregar espelho preenchido</h2><p>Selecione ou arraste um .xlsx ou .xlsm com a aba Manobra.</p><input class="file" id="inputfile" type="file" accept=".xlsx,.xlsm"><button class="btn primary" onclick="$('inputfile').click()">Importar espelho preenchido</button><div id="loading" class="muted" role="status"></div></div><details class="panel"><summary>Opções da manobra</summary><label>Identificador da manobra no dia<input id="receipt-event" value="${esc(receiptEvent)}" oninput="receiptEvent=this.value" maxlength="40" pattern="[A-Za-z0-9_-]+" aria-label="Identificador da manobra"></label><p>Use o mesmo identificador ao revisar uma manobra. Use outro identificador para uma segunda manobra independente do mesmo dia.</p></details>` +
    (p
      ? `<div class="panel"><h2>Prévia da importação</h2><p>${esc(p.file)} · ${br(p.date)}</p>${attentionBanner(attentionMatches(p.recs))}<div class="grid" style="margin-top:12px">${kpi("Registros", p.recs.length, "Linhas válidas")}${kpi("Não cadastrados", p.unknown, "Não alteram estoque", "gold")}${kpi("Saldo do espelho ausente", p.missing, "Conferência do arquivo", "gold")}${kpi("Duplicados exatos", p.duplicates, "Não serão incluídos")}</div><p>Mesmo código e mesma data com dados diferentes: ${p.conflicts}. A coluna Confirmação representa a entrada recebida. Revisões aplicam apenas a diferença da quantidade da entrada anterior.</p><div class="actions" style="margin:15px 0">${receiptBeforeReset(p.date) ? `<p role="status">${esc(receiptBeforeReset(p.date))}</p>` : '<button class="btn primary" onclick="commitImport()">Confirmar importação</button>'}<button class="btn" onclick="pending=null;render()">Cancelar</button></div>${table(
          ["Código", "Descrição", "Saldo", "Solicitado", "Confirmado"],
          p.recs
            .slice(0, 10)
            .map(
              (r) =>
                `<tr><td>${esc(r.code)}</td><td>${esc(r.name)}</td><td>${fmt(r.saldo)}</td><td>${fmt(r.requested)}</td><td>${fmt(r.confirmed)}</td></tr>`,
            )
            .join(""),
        )}</div>`
      : "") +
    `<div class="panel" style="margin-top:16px"><h2>Histórico de cargas</h2>${table(
      ["Data fonte", "Arquivo", "Registros", "Carregado em (BRT)"],
      state.batches
        .slice()
        .reverse()
        .map(
          (b) =>
            `<tr><td>${br(b.day)}</td><td>${esc(b.file)}</td><td>${fmt(b.count)}</td><td>${time(b.loaded)}</td></tr>`,
        )
        .join(""),
    )}</div>`
  );
}
function bindDrop() {
  let d = $("drop"),
    i = $("inputfile");
  i.onchange = () => i.files[0] && loadFile(i.files[0]);
  d.ondragover = (e) => {
    e.preventDefault();
    d.classList.add("drag");
  };
  d.ondragleave = () => d.classList.remove("drag");
  d.ondrop = (e) => {
    e.preventDefault();
    d.classList.remove("drag");
    if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]);
  };
}
let loadSeq = 0;
async function loadFile(f) {
  const event = $("receipt-event")?.value.trim() || "principal";
  let seq = ++loadSeq;
  pending = null;
  $("loading").textContent = "Lendo arquivo local…";
  try {
    let p = await readManobra(f, event),
      keys = new Set(activeReceipts().map(recKey)),
      dates = new Set(state.receipts.map((r) => receiptIdentity(r)));
    await refreshMirrorAttention();
    if (seq !== loadSeq || current !== "import") return;
    p.duplicates = p.recs.filter((r) => keys.has(recKey(r))).length;
    p.conflicts = p.recs.filter(
      (r) => !keys.has(recKey(r)) && dates.has(receiptIdentity(r)),
    ).length;
    pending = p;
    render();
    toast("Espelho validado. Revise a prévia.");
  } catch (e) {
    if (seq === loadSeq && current === "import") {
      render();
      $("loading").textContent = "Falha: " + e.message;
      toast("Falha na importação: " + e.message);
    }
  }
}
let importCommitting = false;
async function commitImport() {
  if (failed || dirty || importCommitting) {
    toast("Recarregue o estoque antes de fazer novos lançamentos.");
    return;
  }
  const p = pending;
  if (!p) return;
  const oldMirror = receiptBeforeReset(p.date);
  if (oldMirror) {
    toast(oldMirror);
    return;
  }
  importCommitting = true;
  try {
    const attentionReviewed = await reviewMirrorAttention(p.recs);
    if (current !== "import" || pending !== p) return;
    if (!attentionReviewed) {
      render();
      return;
    }
    if (
      p.conflicts &&
      !confirm(
        "Há revisões da mesma data e código. A diferença entre a quantidade anterior e a nova será aplicada quando houver histórico de contribuição. Continuar?",
      )
    )
      return;
    const at = stamp();
    const plan = planReceipts(state.items, state.receipts, p.recs, at, { physicalOnly: true });
    for (const [code, item] of plan.changed) Object.assign(map.get(code), item);
    state.receipts.push(...plan.receipts);
    state.audit.push(...plan.audit);
    if (plan.receipts.length)
      state.batches.push({
        day: p.date,
        file: p.file,
        count: plan.receipts.length,
        loaded: at,
      });
    if (plan.receipts.length && !(await save(attentionReviewed))) {
      toast("A gravação não foi confirmada. Atualize o estoque antes de tentar novamente.");
      return;
    }
    pending = null;
    render();
    toast(
      plan.receipts.length +
        " registros processados. " +
        (p.recs.length - plan.receipts.length) +
        " duplicados ignorados. Confira os motivos na auditoria.",
    );
  } catch (error) {
    toast(error.message);
  } finally {
    importCommitting = false;
  }
}
function auditView() {
  return (
    heading(
      "07 / Rastreabilidade",
      "Histórico e auditoria",
      "Consulte as alterações na ordem em que ocorreram, com data, horário e código do item.",
      `<button class="btn" onclick="exportAudit()">Exportar Excel</button>`,
    ) +
    table(
      ["Data e hora (BRT)", "Operação", "Código", "Detalhes"],
      state.audit
        .slice()
        .reverse()
        .slice(0, 200)
        .map(
          (a) =>
            `<tr><td class="nowrap">${time(a.at)}</td><td>${esc(a.action)}</td><td>${esc(a.code)}</td><td style="word-break:break-word;max-width:780px">${esc(a.detail)}</td></tr>`,
        )
        .join(""),
    ) +
    `<p>Mostrando até 200 eventos recentes. A exportação contém todos os ${fmt(state.audit.length)} eventos.</p>`
  );
}
let stocktakeSession = null, stocktakeHistory = [], stocktakePrivateDrafts = [], stocktakeMessage = "";
let stocktakeLoading = false, stocktakeSaving = false, stocktakeExporting = false, stocktakeWatching = false;
let stocktakeWatchUnavailable = false;
let stocktakeCode = "", stocktakeCorrecting = false, stocktakeFilter = "all", stocktakeInputVersion = null, stocktakeLineVersion = null;
let stocktakeUnidentified = false, stocktakePhoto = "", stocktakePhotoLoading = false, stocktakePhotoGeneration = 0;
let stocktakeInitialCode = "";
const stocktakeFormat = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 6 });
const stocktakeQty = (value) => value === null ? "—" : stocktakeFormat.format(value);
const stocktakePendingKey = "cyara:stocktake-pending:" + (window.hsbBoot.account?.user?.id || "bootstrap");
let stocktakePending = null;
try { stocktakePending = JSON.parse(sessionStorage.getItem(stocktakePendingKey) || "null"); } catch {}
function openStocktake() {
  if (window.parent !== window) window.parent.location.hash = "module/stocktake";
  else navigate("stocktake");
}
async function stocktakeRequest(path = "", body) {
  const response = await hsbFetch("/api/stocktakes" + path, {
    signal: AbortSignal.timeout(20000),
    ...(body ? {
      method: "POST", headers: { "Content-Type": "application/json", "X-HSB-Request": "1" },
      body: JSON.stringify(body),
    } : {}),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(Error(result.message || "O servidor não confirmou a operação."), { status: response.status });
  return result;
}
async function loadStocktake(id, code) {
  if (stocktakeLoading || stocktakeSaving) return;
  stocktakeLoading = true;
  stocktakeInitialCode = typeof code === "string" && map.has(code) ? code : "";
  try {
    const result = await stocktakeRequest(id ? "?id=" + encodeURIComponent(id) : "");
    stocktakeSession = result.session;
    stocktakeHistory = result.history;
    stocktakePrivateDrafts = result.privateDrafts ?? [];
    stocktakeWatchUnavailable = false;
    stocktakeCode = "";
    stocktakeCorrecting = false;
    stocktakeUnidentified = false;
    clearStocktakePhoto();
    stocktakeMessage = stocktakePending ? "Há uma operação aguardando confirmação. Verifique antes de continuar." : "";
  } catch (error) {
    stocktakeMessage = error.message || "O inventário está temporariamente indisponível.";
  } finally {
    stocktakeLoading = false;
    if (current === "stocktake") {
      render();
      if (stocktakeSession && stocktakeInitialCode) chooseStocktakeCode(stocktakeInitialCode, false, false);
    }
  }
}
async function watchStocktake() {
  if (document.hidden || current !== "stocktake" || stocktakeLoading || stocktakeSaving ||
      stocktakeWatching || stocktakePending || stocktakeExporting ||
      (stocktakeSession?.closed && stocktakeSession.review?.status !== "pending")) return;
  const observed = stocktakeSession;
  const params = new URLSearchParams({
    known: observed ? observed.id + ":" + observed.version : "empty",
    ...(observed ? { id: observed.id } : {}),
  });
  stocktakeWatching = true;
  try {
    const fresh = await stocktakeRequest("?" + params);
    if (current !== "stocktake" || stocktakeSession !== observed ||
        stocktakeSaving || stocktakePending || stocktakeLoading) return;
    if (stocktakeWatchUnavailable) {
      stocktakeWatchUnavailable = false;
      $("stocktake-status").textContent = stocktakeMessage;
    }
    if (fresh.unchanged) return;
    stocktakeSession = fresh.session;
    stocktakeHistory = fresh.history;
    stocktakePrivateDrafts = fresh.privateDrafts ?? [];
    if (!observed || !fresh.session || fresh.session.closed) {
      stocktakeMessage = fresh.session?.closed ? (fresh.session.review?.status === "pending" ?
        "Inventário finalizado e enviado para aprovação." : "Decisão registrada pela administração.") : "";
      render();
      if (fresh.session && !fresh.session.closed && stocktakeInitialCode) chooseStocktakeCode(stocktakeInitialCode, false, false);
    } else {
      $("stocktake-summary").innerHTML = stocktakeSummary();
      $("stocktake-list").innerHTML = stocktakeList();
      const finish = $("stocktake-finish");
      if (finish) finish.disabled = !stocktakeHasItems(fresh.session);
      const selection = $("stocktake-selected");
      const counted = fresh.session.entries.find((entry) => entry.code === stocktakeCode);
      if (selection && stocktakeCorrecting && (!counted ||
          (counted.version ?? fresh.session.version) !== stocktakeLineVersion)) {
        selection.textContent = counted ? "Outra pessoa alterou este total. Selecione a linha novamente para corrigir." :
          "Outra pessoa removeu este item. Selecione o material novamente para adicionar uma nova contagem.";
        $("stocktake-add").disabled = true;
        $("stocktake-add").dataset.conflict = "1";
      } else if (selection && !stocktakeCorrecting && counted) {
        selection.textContent = counted.code + " · " + counted.name + " · Já contado: " + stocktakeQty(counted.qty);
      } else if (selection && !stocktakeCorrecting && stocktakeCode && observed.entries.some((entry) => entry.code === stocktakeCode)) {
        selection.textContent = "Outra pessoa removeu este item. Selecione o material novamente para adicionar uma nova contagem.";
        $("stocktake-add").disabled = true;
        $("stocktake-add").dataset.conflict = "1";
      }
    }
  } catch {
    if (current === "stocktake" && !stocktakeLoading && !stocktakeSaving && !stocktakePending) {
      stocktakeWatchUnavailable = true;
      $("stocktake-status").textContent = "A atualização da equipe será retomada assim que houver conexão.";
    }
  } finally {
    stocktakeWatching = false;
  }
}
setInterval(watchStocktake, 6000);
window.addEventListener("focus", watchStocktake);
document.addEventListener("visibilitychange", watchStocktake);
function stocktakeStatus(entry) {
  if (entry.system === null) return { delta: null, state: "Sem referência", action: "Verificar saldo sistêmico", tone: "neutral" };
  const delta = Number((entry.qty - entry.system).toFixed(6));
  if (delta < 0) return { delta, state: "Falta", action: "Revisar baixa do saldo sistêmico", tone: "short" };
  if (delta > 0) return { delta, state: "Sobra", action: "Revisar devolução do excedente", tone: "excess" };
  return { delta, state: "Conferido", action: "Sem ajuste", tone: "ok" };
}
function stocktakeChanged(entry) {
  return entry.systemAtClose !== undefined &&
    (entry.system !== entry.systemAtClose || entry.systemDay !== entry.systemDayAtClose);
}
function stocktakeReviewLabel(review) {
  return ({ pending: "Aguardando aprovação administrativa", approved: "Aprovado · saldo físico atualizado",
    rejected: "Recusado · saldo físico preservado" })[review?.status] ?? "Inventário concluído";
}
function stocktakeRows() {
  const entries = stocktakeSession?.entries ?? [];
  return [...entries].reverse().filter((entry) =>
    stocktakeFilter === "all" || stocktakeStatus(entry).tone === stocktakeFilter);
}
const pendingStocktakePhotos = (session) => (session?.photos ?? []).filter((photo) => photo.status === "pending");
const stocktakeHasItems = (session) => !!(session.entries.length || pendingStocktakePhotos(session).length);
function stocktakeList() {
  if (!stocktakeSession) return "";
  const canCorrect = !stocktakeSession.closed && hasAccess("inventory.write") && !stocktakePending;
  const photos = stocktakeSession.photos ?? [];
  const photoCounts = new Map();
  for (const photo of photos) {
    if (photo.status === "linked") photoCounts.set(photo.code, (photoCounts.get(photo.code) ?? 0) + 1);
  }
  const unidentified = pendingStocktakePhotos(stocktakeSession).map((photo) => `<article class="stocktake-line stocktake-photo-line">
    <div><small>Código a identificar</small><strong>Item com foto · ${stocktakeQty(photo.qty)} un.</strong>
      <small>Registrado por ${esc(photo.who)}</small>${photo.note ? `<p>${esc(photo.note)}</p>` : ""}</div>
    ${canCorrect ? `<div class="stocktake-line-actions"><button type="button" class="btn" onclick="removeStocktakePhoto('${esc(photo.id)}')">Remover item</button></div>` : ""}</article>`);
  const identified = stocktakeRows().map((entry) => {
    const summary = stocktakeStatus(entry);
    const approvedDifference = stocktakeSession.review?.status === "approved" ? stocktakeClosingDifference(entry) : null;
    return `<article class="stocktake-line"><div><small>${esc(entry.code)}</small><strong>${esc(entry.name)}</strong>
      ${entry.countedBy ? `<small>Último registro por ${esc(entry.countedBy)}</small>` : ""}
      ${photoCounts.has(entry.code) ? `<small>Fotos anexadas: ${photoCounts.get(entry.code)}</small>` : ""}
      ${entry.note ? `<p>${esc(entry.note)}</p>` : ""}</div>
      <dl><div><dt>Sistêmico na abertura</dt><dd>${stocktakeQty(entry.system)}</dd></div><div><dt>Físico contado</dt><dd>${stocktakeQty(entry.qty)}</dd></div>
      <div><dt>Diferença</dt><dd>${summary.delta > 0 ? "+" : ""}${stocktakeQty(summary.delta)}</dd></div></dl>
      <div><span class="stocktake-tag ${summary.tone}">${summary.state}</span><p>${summary.action}</p>
      ${stocktakeChanged(entry) ? "<small>Sistêmico mudou após a abertura.</small>" : ""}
      ${approvedDifference ? `<small>Diferença no fechamento ${stocktakeQty(approvedDifference)}</small>
        <a class="btn operation-context-link" target="_top" href="${attentionLink(entry.code, [{ kind: "stocktake", id: stocktakeSession.id }])}">Acompanhar divergência</a>` : ""}
      ${canCorrect ? `<div class="stocktake-line-actions">
        <button type="button" class="btn" onclick="chooseStocktakeCode('${esc(entry.code)}',true)">Corrigir total</button>
        <button type="button" class="btn" onclick="removeStocktakeItem('${esc(entry.code)}')">Remover item</button>
      </div>` : ""}</div></article>`;
  });
  return [...unidentified, ...identified].join("") || '<p class="stocktake-empty">Nenhum material neste filtro.</p>';
}
function stocktakeSummary() {
  const entries = stocktakeSession?.entries ?? [];
  const metrics = entries.map(stocktakeStatus);
  const divergences = metrics.filter(({ tone }) => tone === "short" || tone === "excess").length;
  const missing = metrics.filter(({ tone }) => tone === "neutral").length;
  const pending = pendingStocktakePhotos(stocktakeSession).length;
  return `<div><strong>${entries.length}</strong> materiais contados</div>
    ${pending ? `<div><strong>${pending}</strong> com código a identificar</div>` : ""}
    <div><strong>${divergences}</strong> divergências</div><div><strong>${missing}</strong> sem referência</div>`;
}
function stocktakeView() {
  const s = stocktakeSession;
  const writable = hasAccess("inventory.write");
  const disabled = stocktakeSaving || !!stocktakePending;
  const history = stocktakeHistory.length
    ? `<label>Inventários concluídos<select aria-label="Inventários concluídos" onchange="if(this.value)loadStocktake(this.value)">
      <option value="">Selecione um inventário</option>${stocktakeHistory.map((row) =>
      `<option value="${esc(row.id)}" ${s?.closed && row.id === s.id ? "selected" : ""}>${time(row.closed)} · ${row.count} materiais${row.status ? " · " + stocktakeReviewLabel({ status: row.status }) : ""}</option>`).join("")}</select></label>`
    : "";
  const privateDrafts = stocktakePrivateDrafts.length
    ? `<label>Rascunhos individuais antigos<select aria-label="Rascunhos individuais antigos" onchange="if(this.value)loadStocktake(this.value)">
      <option value="">Selecione uma contagem antiga</option>${stocktakePrivateDrafts.map((row) =>
      `<option value="${esc(row.id)}" ${row.id === s?.id ? "selected" : ""}>${time(row.started)} · ${row.count} materiais</option>`).join("")}</select></label>`
    : "";
  return `<section class="panel stocktake-panel"><h1>Inventário físico</h1>
    <div class="actions stocktake-actions">${history}${privateDrafts}
      ${s && (s.closed || !s.shared) ? '<button type="button" class="btn" onclick="loadStocktake()">Voltar ao inventário da equipe</button>' : ""}
      <button type="button" class="btn" onclick="loadStocktake(stocktakeSession?.id)">Atualizar inventário</button></div>
    <p id="stocktake-status" role="status">${esc(stocktakeMessage)}</p>
    ${stocktakePending ? '<button type="button" class="btn primary" onclick="saveStocktake(stocktakePending)">Verificar operação pendente</button>' : ""}
    ${!s ? (writable ? `<p>Abra uma contagem para toda a equipe. As quantidades registradas pelos participantes aparecem no mesmo inventário.</p>
      ${stocktakeInitialCode ? `<p>Material selecionado · ${esc(stocktakeInitialCode)} · ${esc(map.get(stocktakeInitialCode)?.name)}</p>` : ""}
      <button type="button" class="btn primary" onclick="saveStocktake({action:'start'})" ${disabled ? "disabled" : ""}>Iniciar inventário</button>`
      : "<p>Nenhum inventário em aberto para a equipe.</p>") : `
    <p><strong>${s.shared ? "Inventário compartilhado" : "Inventário individual anterior"}</strong> · Iniciado por ${esc(s.operator)}<br>Abertura ${time(s.started)} · Revisão de referência ${s.revision}
      ${s.closed ? " · Fechamento " + time(s.closed) : ""}</p>
    <div class="stocktake-summary" id="stocktake-summary">${stocktakeSummary()}</div>
    ${s.closed ? `<p><strong>${stocktakeReviewLabel(s.review)}</strong>${s.review?.decidedAt ? ` · ${esc(s.review.decidedBy)} · ${time(s.review.decidedAt)}` : ""}</p>
      ${s.review?.reason ? `<p>${esc(s.review.reason)}</p>` : ""}
      <p>O relatório compara a contagem com o saldo da abertura e inclui o saldo encontrado no fechamento.</p>
      <button type="button" class="btn primary" id="stocktake-export" onclick="exportStocktake()">Baixar relatório de divergências</button>`
      : writable ? `<form id="stocktake-form" onsubmit="submitStocktake(event)">
      <fieldset ${disabled ? "disabled" : ""}><legend>Registrar contagem</legend>
        <button type="button" class="btn stocktake-mode" id="stocktake-no-code" aria-pressed="false" onclick="selectUnidentifiedStocktake(!stocktakeUnidentified)">Item sem código identificado</button>
        <label id="stocktake-search-field">Buscar material<input type="search" id="stocktake-search" maxlength="120" autocomplete="off" placeholder="Código, P12 ou descrição" oninput="searchStocktake()"></label>
        <div id="stocktake-suggestions" aria-live="polite"></div>
        <p id="stocktake-selected" role="status"></p>
        <div class="stocktake-form-fields"><label><span id="stocktake-qty-label">Quantidade desta contagem</span><input id="stocktake-qty" type="text" inputmode="decimal" maxlength="24" required></label>
        <label>Observação<input id="stocktake-note" type="text" maxlength="240" placeholder="Ex.: prateleira ou lote"></label></div>
        <div class="stocktake-photo-box"><strong id="stocktake-photo-label">Foto do item (opcional)</strong>
          <div class="stocktake-line-actions">
            <button type="button" class="btn" onclick="$('stocktake-camera-file').click()">Tirar foto</button>
            <button type="button" class="btn" onclick="$('stocktake-gallery-file').click()">Escolher da galeria</button>
            <button type="button" class="btn" id="stocktake-clear-photo" onclick="clearStocktakePhoto();updateStocktakePhoto()" ${stocktakePhoto ? "" : "hidden"}>Retirar foto</button>
          </div>
          <input id="stocktake-camera-file" type="file" accept="image/*" capture="environment" hidden onchange="readStocktakePhoto(this)">
          <input id="stocktake-gallery-file" type="file" accept="image/*" hidden onchange="readStocktakePhoto(this)">
          <img id="stocktake-photo-preview" alt="Prévia da foto do item" ${stocktakePhoto ? `src="data:image/jpeg;base64,${esc(stocktakePhoto)}"` : "hidden"}>
          <small id="stocktake-photo-feedback" role="status"></small>
        </div>
        <button type="submit" class="btn primary" id="stocktake-add" disabled>Adicionar à contagem</button>
      </fieldset></form>` : ""}
    <label class="stocktake-filter">Exibir<select aria-label="Filtrar contagem" onchange="stocktakeFilter=this.value;$('stocktake-list').innerHTML=stocktakeList()">
      ${[["all","Todos os contados"],["short","Só faltas"],["excess","Só sobras"],["ok","Só conferidos"],["neutral","Sem referência"]].map(([value,label]) =>
        `<option value="${value}" ${stocktakeFilter === value ? "selected" : ""}>${label}</option>`).join("")}</select></label>
    <div id="stocktake-list">${stocktakeList()}</div>
    ${!s.closed && writable ? `<button type="button" id="stocktake-finish" class="btn" onclick="finishStocktake()" ${!stocktakeHasItems(s) || disabled ? "disabled" : ""}>Finalizar inventário</button>` : ""}`}
  </section>`;
}
function searchStocktake() {
  if (stocktakeUnidentified) return;
  const query = norm($("stocktake-search").value.trim());
  stocktakeCode = "";
  stocktakeCorrecting = false;
  $("stocktake-selected").textContent = "";
  $("stocktake-qty-label").textContent = "Quantidade desta contagem";
  $("stocktake-add").textContent = "Adicionar à contagem";
  $("stocktake-add").disabled = true;
  delete $("stocktake-add").dataset.conflict;
  const matches = query ? state.items.filter((item) =>
    item.code.startsWith(query) || norm(item.p12).includes(query) || norm(item.name).includes(query))
    .sort((a, b) => Number(b.code === query) - Number(a.code === query)).slice(0, 8) : [];
  $("stocktake-suggestions").innerHTML = matches.map((item) =>
    `<button type="button" class="btn" onclick="chooseStocktakeCode('${esc(item.code)}')">${esc(item.code)} · ${esc(item.name)}</button>`).join("") ||
    (query ? "<p>Nenhum material encontrado.</p>" : "");
}
function chooseStocktakeCode(code, correct = false, focus = true) {
  const item = map.get(code);
  if (!item || stocktakeSaving || stocktakePending || !$("stocktake-form")) return;
  const counted = stocktakeSession.entries.find((entry) => entry.code === code);
  if (correct && !counted) return;
  if (stocktakeUnidentified) selectUnidentifiedStocktake(false);
  stocktakeCode = code;
  stocktakeCorrecting = correct;
  stocktakeInputVersion = stocktakeSession.version;
  stocktakeLineVersion = counted?.version ?? stocktakeSession.version;
  $("stocktake-search").value = code;
  $("stocktake-suggestions").replaceChildren();
  $("stocktake-selected").textContent = code + " · " + item.name +
    (counted ? " · Já contado: " + stocktakeQty(counted.qty) : "");
  $("stocktake-qty-label").textContent = correct ? "Novo total contado" : "Quantidade desta contagem";
  $("stocktake-qty").value = correct ? counted.qty : "";
  $("stocktake-note").value = correct ? counted.note : "";
  $("stocktake-add").textContent = correct ? "Salvar correção do total" : "Adicionar à contagem";
  delete $("stocktake-add").dataset.conflict;
  $("stocktake-add").disabled = stocktakePhotoLoading;
  if (focus) {
    $("stocktake-qty").scrollIntoView({ block: "nearest" });
    $("stocktake-qty").focus({ preventScroll: true });
  }
}
function selectUnidentifiedStocktake(enabled) {
  stocktakeUnidentified = enabled;
  stocktakeCode = "";
  stocktakeCorrecting = false;
  stocktakeInputVersion = stocktakeSession.version;
  $("stocktake-no-code").setAttribute("aria-pressed", String(enabled));
  $("stocktake-search-field").hidden = enabled;
  $("stocktake-search").value = "";
  $("stocktake-suggestions").replaceChildren();
  $("stocktake-qty-label").textContent = "Quantidade desta contagem";
  $("stocktake-photo-label").textContent = enabled ? "Foto do item (obrigatória)" : "Foto do item (opcional)";
  $("stocktake-selected").textContent = enabled ? "O administrador vai identificar o código pela foto." : "";
  $("stocktake-add").textContent = enabled ? "Salvar para identificação" : "Adicionar à contagem";
  delete $("stocktake-add").dataset.conflict;
  updateStocktakePhoto();
}
function clearStocktakePhoto() {
  stocktakePhotoGeneration++;
  stocktakePhotoLoading = false;
  stocktakePhoto = "";
}
function updateStocktakePhoto(message = "") {
  const preview = $("stocktake-photo-preview");
  if (!preview) return;
  preview.hidden = !stocktakePhoto;
  if (stocktakePhoto) preview.src = "data:image/jpeg;base64," + stocktakePhoto;
  else preview.removeAttribute("src");
  $("stocktake-clear-photo").hidden = !stocktakePhoto;
  $("stocktake-photo-feedback").textContent = message;
  const submit = $("stocktake-add");
  submit.disabled = stocktakePhotoLoading || (stocktakeUnidentified ? !stocktakePhoto : !stocktakeCode || submit.dataset.conflict === "1");
}
async function readStocktakePhoto(input) {
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  clearStocktakePhoto();
  if (file.size > 30 * 1024 * 1024) {
    updateStocktakePhoto("A foto é grande demais. Tire outra foto ou escolha uma imagem menor.");
    return;
  }
  const generation = ++stocktakePhotoGeneration;
  stocktakePhotoLoading = true;
  updateStocktakePhoto("Preparando foto…");
  const url = URL.createObjectURL(file);
  let feedback = "";
  try {
    const photo = new Image();
    photo.src = url;
    await photo.decode();
    if (current !== "stocktake" || generation !== stocktakePhotoGeneration) return;
    const scale = Math.min(1, 1440 / Math.max(photo.naturalWidth, photo.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(photo.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(photo.naturalHeight * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(photo, 0, 0, canvas.width, canvas.height);
    let jpeg = canvas.toDataURL("image/jpeg", 0.81).split(",")[1];
    if (jpeg?.length > 560000) jpeg = canvas.toDataURL("image/jpeg", 0.62).split(",")[1];
    if (!jpeg || jpeg.length > 560000) throw Error("Foto acima do limite.");
    stocktakePhoto = jpeg;
    feedback = "Foto pronta para enviar.";
  } catch {
    feedback = "Não foi possível preparar a foto. Tire outra ou selecione uma imagem JPEG ou PNG.";
  } finally {
    URL.revokeObjectURL(url);
    if (generation === stocktakePhotoGeneration) {
      stocktakePhotoLoading = false;
      if (current === "stocktake") updateStocktakePhoto(feedback);
    }
  }
}
function submitStocktake(event) {
  event.preventDefault();
  if (stocktakePhotoLoading || $("stocktake-add").disabled) return;
  const qty = asNum($("stocktake-qty").value);
  if ((!stocktakeUnidentified && !stocktakeCode) || (stocktakeUnidentified && !stocktakePhoto) ||
      qty === null || qty < 0 || Number(qty.toFixed(6)) !== qty) {
    $("stocktake-status").textContent = "Informe a quantidade e selecione o material ou inclua a foto para identificação.";
    return;
  }
  void saveStocktake({
    action: stocktakeUnidentified ? "photo-pending" : stocktakeCorrecting ? "correct" : "add",
    code: stocktakeCode, qty, note: $("stocktake-note").value,
    ...(stocktakePhoto ? { photo: stocktakePhoto } : {}),
    version: stocktakeInputVersion, ...(stocktakeCorrecting ? { lineVersion: stocktakeLineVersion } : {}),
  });
}
async function finishStocktake() {
  if (!confirm("Finalizar esta contagem e enviar para aprovação administrativa? A equipe poderá abrir o relatório após o fechamento.")) return;
  await saveStocktake({ action: "finish" });
}
function removeStocktakeItem(code) {
  const session = stocktakeSession;
  const entry = session?.entries.find((item) => item.code === code);
  if (!entry || session.closed || stocktakeSaving || stocktakeLoading || stocktakePending) return;
  if (!confirm(`Remover ${entry.code} · ${entry.name} (${stocktakeQty(entry.qty)}) desta contagem? O total deste código será retirado para toda a equipe.`)) return;
  void saveStocktake({ action: "remove", code, version: session.version, lineVersion: entry.version ?? session.version });
}
function removeStocktakePhoto(photoId) {
  const photo = pendingStocktakePhotos(stocktakeSession).find((item) => item.id === photoId);
  if (!photo || stocktakeSession.closed || stocktakeSaving || stocktakeLoading || stocktakePending) return;
  if (confirm(`Remover a contagem com foto de ${stocktakeQty(photo.qty)} un.?`)) {
    void saveStocktake({ action: "remove-photo", photoId });
  }
}
function setStocktakePending(value) {
  stocktakePending = value;
  try {
    if (value) sessionStorage.setItem(stocktakePendingKey, JSON.stringify(value));
    else sessionStorage.removeItem(stocktakePendingKey);
  } catch {}
}
async function saveStocktake(change) {
  if (stocktakeSaving || stocktakeLoading || (stocktakePending && stocktakePending !== change)) return;
  const operation = change.key ? change : {
    ...change, ...(change.action === "start" ? {} : { id: stocktakeSession.id, version: change.version ?? stocktakeSession.version }),
    key: crypto.randomUUID(),
  };
  setStocktakePending(operation);
  stocktakeSaving = true;
  stocktakeMessage = "Confirmando no servidor…";
  render();
  let restoreInput = false;
  try {
    stocktakeSession = await stocktakeRequest("", operation);
    stocktakeCode = "";
    stocktakeUnidentified = false;
    clearStocktakePhoto();
    stocktakeFilter = "all";
    setStocktakePending(null);
    if (operation.action === "finish" && stocktakeSession.closed) {
      const { id, started, closed, entries } = stocktakeSession;
      if (!stocktakeHistory.some((row) => row.id === id)) stocktakeHistory.unshift({ id, started, closed, count: entries.length, status: stocktakeSession.review?.status });
    }
    stocktakeMessage = ["remove", "remove-photo"].includes(operation.action) ? "Remoção registrada no inventário." :
      operation.action === "photo-pending" ? "Foto e quantidade salvas para identificação." :
      stocktakeSession.closed ? "Inventário finalizado e enviado para aprovação." :
        stocktakeSession.shared ? "Contagem salva para a equipe." : "Contagem salva na sua conta.";
  } catch (error) {
    if (error.status && error.status < 500) {
      setStocktakePending(null);
      restoreInput = ["add", "correct", "photo-pending"].includes(operation.action);
    }
    stocktakeMessage = error.message || "Não foi possível confirmar a operação. Verifique a contagem pendente.";
    if (error.status === 409) {
      try {
        const latest = await stocktakeRequest("?id=" + encodeURIComponent(operation.id));
        stocktakeSession = latest.session;
        stocktakeHistory = latest.history;
        stocktakePrivateDrafts = latest.privateDrafts ?? [];
        stocktakeMessage = "Contagem atualizada. Confira o lançamento antes de tentar novamente.";
      } catch {}
    }
  } finally {
    stocktakeSaving = false;
    if (current === "stocktake") {
      render();
      if (restoreInput && $("stocktake-form") &&
          (operation.action !== "correct" || stocktakeSession.entries.some((entry) => entry.code === operation.code))) {
        stocktakePhoto = operation.photo ?? "";
        if (operation.action === "photo-pending") selectUnidentifiedStocktake(true);
        else chooseStocktakeCode(operation.code, operation.action === "correct");
        updateStocktakePhoto();
        $("stocktake-qty").value = operation.qty;
        $("stocktake-note").value = operation.note;
      } else if (operation.action === "start" && stocktakeSession && stocktakeInitialCode && !stocktakePending) {
        chooseStocktakeCode(stocktakeInitialCode, false, false);
      } else if (["add", "remove", "photo-pending", "remove-photo"].includes(operation.action) && !stocktakePending) {
        $("stocktake-search")?.focus({ preventScroll: true });
      }
    }
  }
}
async function exportStocktake() {
  const s = stocktakeSession;
  if (!s?.closed || stocktakeExporting) return;
  stocktakeExporting = true;
  const exportButton = $("stocktake-export");
  exportButton.disabled = true;
  let activity;
  try {
    ({ activity } = await stocktakeRequest("/" + encodeURIComponent(s.id) + "/activity"));
  } catch {
    $("stocktake-status")?.replaceChildren("Não foi possível carregar os registros da equipe. Tente baixar novamente.");
    return;
  } finally {
    stocktakeExporting = false;
    exportButton.disabled = false;
  }
  const headers = ["Código", "Descrição", "Segmento", "Sistêmico na abertura", "Data do saldo na abertura",
    "Físico registrado na abertura", "Físico contado", "Diferença", "Situação", "Ação sugerida",
    "Quantidade a revisar", "Sistêmico no fechamento", "Data do saldo no fechamento", "Observação", "Contado em"];
  const rows = s.entries.map((entry) => {
    const { delta, state, action } = stocktakeStatus(entry);
    return [entry.code, entry.name, entry.segment, entry.system, entry.systemDay, entry.physical,
      entry.qty, delta, state, action, delta == null ? null : Math.abs(delta),
      entry.systemAtClose, entry.systemDayAtClose, entry.note, time(entry.countedAt)];
  }).sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));
  const layout = { headers, freezeCode: true, statusColumn: 8,
    widths: [14,58,23,21,24,22,18,16,23,37,21,23,24,45,23] };
  writeXlsx([
    { ...layout, name: "Divergências", rows: rows.filter((row) => row[8] !== "Conferido") },
    { ...layout, name: "Contagem completa", rows },
    { name: "Resumo", headers: ["Indicador", "Resultado"], widths: [44,93], rows: [
      ["Iniciado por", s.operator], ["Abertura", time(s.started)], ["Fechamento", time(s.closed)],
      ["Decisão", stocktakeReviewLabel(s.review)], ["Avaliado por", s.review?.decidedBy],
      ["Data da decisão", s.review?.decidedAt ? time(s.review.decidedAt) : null],
      ["Revisão do estoque na abertura", s.revision], ["Códigos contados", rows.length],
      ["Contagens com foto aguardando identificação", pendingStocktakePhotos(s).length],
      ["Faltas", rows.filter((row) => row[8] === "Falta").length],
      ["Sobras", rows.filter((row) => row[8] === "Sobra").length],
      ["Conferidos", rows.filter((row) => row[8] === "Conferido").length],
      ["Sem saldo na referência", rows.filter((row) => row[8] === "Sem referência").length],
      ["Mudanças no saldo ou data durante a contagem", s.entries.filter(stocktakeChanged).length],
      ["Como ler a diferença", "Físico contado menos saldo sistêmico registrado na abertura."],
      ["Escopo", "Somente materiais contados. As ações são sugestões para revisão."],
    ] },
    {
      name: "Registros da equipe",
      headers: ["Data e hora", "Participante", "Operação", "Código", "Quantidade da operação", "Total após registro", "Observação"],
      widths: [24,32,28,16,24,23,46],
      rows: activity.map((event) => [time(event.at), event.who, {
        start: "Abertura", add: "Contagem adicionada", correct: "Correção do total", remove: "Item removido", finish: "Fechamento",
        legacy: "Contagem anterior", approved: "Aprovação", rejected: "Recusa",
        "photo-pending": "Foto para identificação", "photo-linked": "Código identificado pela foto",
        "remove-photo": "Contagem com foto removida", "photo-discarded": "Foto descartada da contagem",
      }[event.action], event.code, event.qty, event.total, event.note]),
    },
  ], "Cyara_Inventario_" + todayInSP() + "_" + s.id.slice(0, 8));
}
function settingsView() {
  let s = state.settings;
  return (
    heading(
      "08 / Sistema",
      "Configurações e backup",
      "Escolha como o Cyara calcula a lista crítica e salve uma cópia do estoque quando precisar.",
    ) +
    `<div class="panel"><h2>Parâmetros operacionais</h2><form id="settingsform" onsubmit="applySettings(event)"><div class="settings"><div><label class="settinglabel">Cobertura desejada (semanas)</label><input type="number" name="weeks" min="0.1" max="52" step="0.1" required value="${s.weeks}"><p>Meta arredondada para cima. Consumo inicial estimado por CD30 × 7.</p></div><div><label class="settinglabel">Prazo de validação preventiva (dias)</label><input type="number" name="days" min="1" max="365" step="1" required value="${s.days}"><p>O prazo considera a data do saldo usado na decisão. Saldo sem data também gera pendência.</p></div><div><label class="settinglabel">Saldo usado para decisões</label><select name="base">${[
      ["recent", "Mais recente (físico em caso de empate)"],
      ["system", "Apenas sistêmico"],
      ["physical", "Apenas físico"],
    ]
      .map(
        ([v, l]) =>
          `<option value="${v}" ${s.base === v ? "selected" : ""}>${l}</option>`,
      )
      .join(
        "",
      )}</select><p>Saldo vazio não é zero. Não soma substitutos.</p></div><div><label class="settinglabel"><input name="confirmed" type="checkbox" ${s.confirmed ? "checked" : ""}> Confirmei a origem do Saldo e a interpretação do CD30</label><p>Ative somente após confirmar com o hospital. As sugestões ainda precisam de revisão.</p></div></div><br><button class="btn primary" type="submit">Salvar parâmetros</button></form></div><div class="two" style="margin-top:18px"><div class="panel"><h2>Cópia do estoque</h2><p>O JSON registra uma posição do estoque e o histórico de recebimentos. A recuperação de arquivos, rascunhos, acessos e inventários usa o banco completo.</p><br><button class="btn primary" onclick="backup()">Exportar backup JSON</button> <button class="btn" onclick="$('restore').click()">Selecionar backup</button><section id="restore-preview" tabindex="-1" hidden></section></div><div class="panel"><h2>Exportação Excel</h2><p>Gere um workbook com Dashboard, Lista crítica, Validação, Inventário, Recebimentos e Auditoria. Os relatórios são retratos dos dados no momento da exportação.</p><br><button class="btn" onclick="exportAll()">Exportar relatório completo</button></div></div>`
  );
}
async function applySettings(e) {
  e.preventDefault();
  if (!hasAccess("settings.write")) {
    toast("Sua conta não pode alterar os parâmetros.");
    return;
  }
  if (failed || dirty) {
    toast(failed ? "Recarregue o estoque antes de salvar parâmetros." : "Aguarde a sincronização antes de salvar parâmetros.");
    return;
  }
  let f = new FormData(e.target),
    weeks = Number(f.get("weeks")),
    days = Number(f.get("days"));
  if (!(
    weeks >= 0.1 &&
    weeks <= 52 &&
    Number.isInteger(days) &&
    days >= 1 &&
    days <= 365
  ))
    return;
  let old = state.settings;
  state.settings = {
    weeks,
    days,
    base: f.get("base"),
    confirmed: f.has("confirmed"),
  };
  state.audit.push({
    at: stamp(),
    action: "Configuração",
    code: "",
    detail: JSON.stringify({ antes: old, depois: state.settings }),
  });
  if (!(await save())) return;
  if (current === "settings") render();
  toast("Parâmetros atualizados.");
}
function download(content, name, type) {
  let blob = content instanceof Blob ? content : new Blob([content], { type }),
    url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function backup() {
  download(
    JSON.stringify(state),
    "HSB_Backup_" +
      day() +
      "_" +
      new Date().toISOString().slice(11, 19).replaceAll(":", "") +
      ".json",
    "application/json",
  );
  toast("Backup gerado. Confirme o download e guarde em local autorizado.");
}
function checkedQty(v, i, label) {
  let n = asNum(v);
  if (
    (v !== null && v !== undefined && String(v).trim() !== "" && n === null) ||
    (n !== null && (n < 0 || n > Number.MAX_SAFE_INTEGER))
  )
    throw Error(label + " inválido na linha " + i);
  return n;
}
function validBackup(v) {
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
      orig = new Map(seed.items.map((x) => [x.code, x]));
    return (
      v?.version === 1 &&
      Array.isArray(v.items) &&
      v.items.length === orig.size &&
      new Set(v.items.map((x) => x.code)).size === orig.size &&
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
let restoreCandidate = null;
$("restore").onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  restoreCandidate = null;
  if (!file) return;
  try {
    if (!hasAccess("backup.restore")) return;
    if (file.size > 100e6) throw Error("Arquivo acima do limite de 100 MB.");
    const snapshot = JSON.parse(await file.text());
    if (!validBackup(snapshot))
      throw Error("Escolha um backup JSON compatível com o cadastro do Cyara.");
    restoreCandidate = snapshot;
    navigate("settings");
    const preview = $("restore-preview");
    preview.innerHTML = `<h2>Confira a cópia antes de restaurar</h2>
      <p><strong>${esc(file.name)}</strong></p>
      <ul><li>${fmt(snapshot.items.length)} materiais cadastrados</li>
      <li>${fmt(snapshot.items.filter((item) => number(item.s)).length)} com saldo sistêmico informado</li>
      <li>${fmt(snapshot.receipts.length)} registros de recebimento</li></ul>
      <p>Restaurar esta cópia substitui o estoque e o histórico em todos os aparelhos. Uma operação com lançamentos, manobras ou inventários vinculados exige recuperação pelo banco completo.</p>
      <p id="restore-status" role="status"></p>
      <div class="actions"><button class="btn" onclick="backup()">Baixar cópia do estado atual</button>
      <button class="btn" onclick="restoreCandidate=null;$('restore-preview').hidden=true">Cancelar</button>
      <button class="btn primary" onclick="confirmRestore(this)">Restaurar esta cópia</button></div>`;
    preview.hidden = false;
    preview.focus();
  } catch (error) {
    toast("Falha ao abrir o backup. " + error.message);
  }
};
async function confirmRestore(button) {
  if (!restoreCandidate || operationalSaving || dirty || failed || !hasAccess("backup.restore")) return;
  const snapshot = structuredClone(restoreCandidate);
  migratePhysical(snapshot);
  const status = $("restore-status");
  operationalSaving = true;
  button.disabled = true;
  status.textContent = "Verificando a restauração…";
  try {
    await sendOperationalChange("/api/state", { revision, restore: snapshot });
    restoreCandidate = null;
    try {
      await reloadOperationalState();
    } catch {
      location.reload();
      return;
    }
    pending = null;
    batchPending = null;
    loadSeq++;
    closeModal();
    index();
    if (recoveryOnly) {
      storageOK = true;
      recoveryOnly = false;
    }
    emailDraft = null;
    emailPriorities.clear();
    navigate("dashboard");
    toast("Backup restaurado e salvo.");
  } catch (error) {
    status.textContent = error.message;
  } finally {
    operationalSaving = false;
    button.disabled = false;
  }
}
const { crc32, zipStore, makeXlsx } = window.hsbExcel;
function conferenceConfirmationColumn(source) {
  const { sheet, lines, cells } = source.parts;
  const heading = cells.get(8);
  const candidates = Object.keys(heading).filter((column) => norm(heading[column]).trim() === "confirmacao");
  if (candidates.length > 1 || (!candidates.length && String(heading.K ?? "").trim()))
    throw Error("A coluna de Confirmação não está identificada de forma única. Confira o cabeçalho da aba Manobra.");
  const column = candidates[0] || "K";
  const replaced = new Set([...lines.values()].map((line) => column + line));
  const shared = new Set();
  for (const cell of nodes(sheet, "c")) {
    if (!replaced.has(cell.getAttribute("r"))) continue;
    const formula = first(cell, "f");
    if (!candidates.length && (formula || first(cell, "v")?.textContent?.trim() || first(cell, "is")?.textContent?.trim()))
      throw Error("A coluna K contém dados sem o cabeçalho Confirmação. Confira o modelo do espelho.");
    if (["array", "dataTable"].includes(formula?.getAttribute("t")))
      throw Error("A coluna de Confirmação contém uma fórmula que abrange outras células.");
    if (formula?.getAttribute("t") === "shared") shared.add(formula.getAttribute("si"));
  }
  if (shared.size && nodes(sheet, "f").some((formula) => formula.getAttribute("t") === "shared" &&
      shared.has(formula.getAttribute("si")) && !replaced.has(formula.parentElement.getAttribute("r"))))
    throw Error("A coluna de Confirmação compartilha fórmulas com outras linhas do espelho.");
  const columnNumber = (letters) => [...letters].reduce((value, ch) => value * 26 + ch.charCodeAt(0) - 64, 0);
  const target = columnNumber(column);
  for (const cell of nodes(sheet, "mergeCell")) {
    const range = cell.getAttribute("ref")?.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/);
    if (range && target >= columnNumber(range[1]) && target <= columnNumber(range[3]) &&
        (range[2] <= 8 && range[4] >= 8 || [...lines.values()].some((line) => line >= Number(range[2]) && line <= Number(range[4]))))
      throw Error("Há células mescladas na coluna de Confirmação. Confira o modelo do espelho.");
  }
  return { column, addHeading: !candidates.length };
}
function fillConferenceWorkbook(source, confirmed, filename) {
  const { archive, target, sheet, book, rel, types, lines } = source.parts;
  const { column, addHeading } = conferenceConfirmationColumn(source);
  const rows = new Map(nodes(sheet, "row").map((row) => [Number(row.getAttribute("r")), row]));
  const namespace = sheet.documentElement.namespaceURI;
  function cellAt(line) {
    const row = rows.get(line);
    const address = column + line;
    const entries = [...row.children].filter((element) => element.localName === "c");
    const existing = entries.find((cell) => cell.getAttribute("r") === address);
    if (existing) return existing;
    const cell = sheet.createElementNS(namespace, "c");
    cell.setAttribute("r", address);
    const next = entries.find((entry) => {
      const letters = entry.getAttribute("r").replace(/\d+$/, "");
      return letters.length > column.length || (letters.length === column.length && letters > column);
    });
    row.insertBefore(cell, next || [...row.children].find((element) => element.localName === "extLst") || null);
    return cell;
  }
  if (addHeading) {
    const header = cellAt(8);
    header.setAttribute("t", "inlineStr");
    const inline = sheet.createElementNS(namespace, "is");
    const text = sheet.createElementNS(namespace, "t");
    text.textContent = "Confirmação";
    inline.append(text);
    header.replaceChildren(inline);
  }
  for (const [code, row] of confirmed) {
    if (!lines.has(code) || !Number.isFinite(row.confirmed) ||
        row.confirmed < 0 || row.confirmed > Number.MAX_SAFE_INTEGER)
      throw Error("Quantidade inválida na confirmação do código " + code + ".");
    const cell = cellAt(lines.get(code));
    for (const child of [...cell.children])
      if (["f", "v", "is"].includes(child.localName)) child.remove();
    cell.removeAttribute("t");
    const value = sheet.createElementNS(namespace, "v");
    value.textContent = String(row.confirmed);
    cell.insertBefore(value, [...cell.children].find((child) => child.localName === "extLst") || null);
  }
  let calculation = first(book, "calcPr");
  if (!calculation) {
    const root = book.documentElement;
    calculation = book.createElementNS(root.namespaceURI, "calcPr");
    const following = [...root.children].find((child) =>
      ["oleSize", "customWorkbookViews", "pivotCaches", "smartTagPr", "smartTagTypes",
        "webPublishing", "fileRecoveryPr", "webPublishObjects", "extLst"].includes(child.localName));
    root.insertBefore(calculation, following ?? null);
  }
  calculation.setAttribute("fullCalcOnLoad", "1");
  calculation.setAttribute("forceFullCalc", "1");
  calculation.setAttribute("calcMode", "auto");
  const serializer = new XMLSerializer();
  // Excel rebuilds the dependency chain after formulas in the confirmation cells become numbers.
  for (const relation of nodes(rel, "Relationship").filter((entry) => entry.getAttribute("Type").endsWith("/calcChain"))) {
    const path = new URL(relation.getAttribute("Target"), "https://workbook.invalid/xl/workbook.xml").pathname;
    archive.delete(path.slice(1));
    relation.remove();
    archive.set("xl/_rels/workbook.xml.rels", serializer.serializeToString(rel));
    if (types) {
      for (const override of nodes(types, "Override"))
        if (override.getAttribute("PartName") === path) override.remove();
      archive.set("[Content_Types].xml", serializer.serializeToString(types));
    }
  }
  archive.set(target, serializer.serializeToString(sheet));
  archive.set("xl/workbook.xml", serializer.serializeToString(book));
  const macro = /\.xlsm$/i.test(filename) || archive.has("xl/vbaProject.bin");
  return {
    column,
    name: (filename.split(/[/\\]/).at(-1).replace(/[\x00-\x1f]/g, "").replace(/\.(xlsx|xlsm)$/i, "") || "Espelho") +
      "_PREENCHIDA." + (macro ? "xlsm" : "xlsx"),
    blob: zipStore(archive, macro ? "application/vnd.ms-excel.sheet.macroEnabled.12" :
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
  };
}
function writeXlsx(sheets, name) {
  download(makeXlsx(sheets), name + ".xlsx");
  toast("Relatório Excel exportado.");
}
function stockSheet(name, a) {
  return {
    name,
    headers: [
      "Código",
      "P12",
      "Descrição oficial",
      "Família",
      "Monitorar",
      "Consumo semanal",
      "Meta",
      "Saldo sistêmico",
      "Data saldo",
      "Timestamp saldo BRT",
      "Quantidade física",
      "Data referência física",
      "Timestamp físico BRT",
      "Origem físico",
      "Divergência F − S",
      "Saldo considerado",
      "Base decisão",
      "Data saldo considerado",
      "A solicitar",
      "Excedente p/ análise",
      "Substitutos oficiais (S/F)",
      "Outros similares e substitutos (S/F)",
      "Última referência",
      "Dias sem atualização",
      "Situação",
      "Saldo histórico sem data",
      "CD30",
      "Fator conversão",
    ],
    rows: a.map((x) => [
      x.code,
      x.p12,
      x.name,
      x.family,
      x.monitor,
      x.weekly,
      x.target,
      x.s,
      x.sd,
      time(x.st),
      x.f,
      x.fd,
      time(x.ft),
      physicalLabel(x),
      x.diff,
      x.stock,
      x.basis,
      x.decisionDate,
      x.shortage,
      x.excess,
      subsText(x),
      subsText(x, true),
      x.last,
      x.age,
      x.status,
      x.hist,
      x.cd30,
      x.factor,
    ]),
  };
}
function operationalSheet(name, a) {
  let validation = name === "Validação";
  let headers = [
    "Código",
    "P12",
    "Descrição oficial",
    "Consumo semanal",
    "Meta",
    "Saldo sistêmico",
    "Quantidade física",
    "Última referência",
    "Data sistêmica",
    "Data física",
    "Timestamp sistêmico BRT",
    "Timestamp físico BRT",
    "Origem físico",
    ...(validation
      ? [
          "Saldo usado na decisão",
          "Data de referência da decisão",
          "Idade do saldo usado (dias)",
        ]
      : []),
    "A solicitar",
    "Excedente",
    "Substitutos oficiais (S/F)",
    "Outros similares e substitutos (S/F)",
    "Situação no CD",
    "Situação",
  ];
  let rows = a.map((x) => [
    x.code,
    x.p12,
    x.name,
    x.weekly,
    x.target,
    x.s,
    x.f,
    x.last,
    x.sd,
    x.fd,
    time(x.st),
    time(x.ft),
    physicalLabel(x),
    ...(validation ? [x.basis, x.decisionDate, x.decisionAge] : []),
    x.shortage,
    x.excess,
    subsText(x),
    subsText(x, true),
    substituteRisk(itemSubstitutes(x.code)),
    x.status,
  ]);
  return { name, headers, rows };
}
function receiptsSheet(a) {
  return {
    name: "Recebimentos",
    headers: [
      "Data lote",
      "Manobra",
      "Código",
      "P12",
      "Descrição espelho",
      "Descrição oficial",
      "Saldo",
      "Solicitado",
      "Confirmado",
      "Diferença",
      "Segmento",
      "Localização",
      "Unidade",
      "OFR original",
      "Situação",
      "Arquivo",
      "Timestamp BRT",
    ],
    rows: a.map((r) => [
      r.day,
      r.event || "principal",
      r.code,
      map.get(r.code)?.p12,
      r.name,
      map.get(r.code)?.name,
      r.saldo,
      r.requested,
      r.confirmed,
      number(r.requested) && number(r.confirmed)
        ? r.confirmed - r.requested
        : null,
      r.segment,
      r.location,
      r.unit,
      r.ofr,
      receiptStatus(r),
      r.file,
      time(r.loaded),
    ]),
  };
}
function auditSheet() {
  return {
    name: "Auditoria",
    headers: ["Data e hora BRT", "Operação", "Código", "Detalhes"],
    rows: state.audit.map((a) => [time(a.at), a.action, a.code, a.detail]),
  };
}
function exportAudit() {
  writeXlsx([auditSheet()], "HSB_Auditoria_" + day());
}
function exportCurrent() {
  if (current === "receipts")
    writeXlsx([receiptsSheet(receiptRows())], "HSB_Recebimentos_" + day());
  else {
    let name = {
      critical: "Lista crítica",
      validation: "Validação",
      inventory: "Inventário",
    }[current];
    const rows = eligibleRows(getRows());
    const main = (current === "inventory" ? stockSheet : operationalSheet)(name, rows);
    writeXlsx([main, substituteSheet(rows, "Similares e substitutos")], "HSB_" + name.replaceAll(" ", "_") + "_" + day());
  }
}
function exportAll() {
  let rec = activeReceipts(),
    r = getRows(),
    m = r.filter((x) => x.monitored),
    crit = r.filter((x) => x.critical),
    val = r.filter((x) => x.validation),
    comp = r.filter((x) => x.diff !== null),
    ok = comp.filter((x) => x.diff === 0),
    stat = [
      "Conforme",
      "Excedente",
      "Parcial",
      "Não atendido",
      "Sem confirmação",
    ];
  let dash = {
    name: "Dashboard",
    headers: ["Indicador", "Valor", "Observação"],
    widths: [43, 20, 70],
    rows: [
      ["Data relatório", day(), "Retrato estático da exportação"],
      ["Cadastro", r.length, "Códigos oficiais"],
      ["Monitorados", m.length, "Auto com consumo positivo ou Sim"],
      ["Críticos", crit.length, "Saldo considerado inferior à meta"],
      ["Validação pendente", val.length, `Prazo ${state.settings.days} dias`],
      [
        "Sem saldo sistêmico",
        r.filter((x) => !number(x.s)).length,
        "Ausência não é zero",
      ],
      ["Divergências", comp.length - ok.length, "Somente com ambos os saldos"],
      [
        "Acuracidade · físico manual",
        comp.some((x) => x.fsource === "Manual" && x.sd === x.fd)
          ? `${((comp.filter((x) => x.fsource === "Manual" && x.sd === x.fd && x.diff === 0).length / comp.filter((x) => x.fsource === "Manual" && x.sd === x.fd).length) * 100).toFixed(1)}%`
          : null,
        "Físico de referência do espelho excluído",
      ],
      [
        "Excedentes para análise",
        r.filter((x) => x.excess > 0).length,
        "Não autoriza devolução",
      ],
      ["Recebimentos", rec.length, "Histórico"],
      ...stat.map((s) => [
        s,
        rec.filter((x) => receiptStatus(x) === s).length,
        "Por registro",
      ]),
      [
        "Cobertura (semanas)",
        state.settings.weeks,
        "Meta arredondada para cima",
      ],
      ["Base da decisão", state.settings.base, "Substitutos não somados"],
      [
        "Premissas confirmadas",
        state.settings.confirmed ? "Sim" : "Não",
        "Saldo espelho e CD30 × 7 a validar; físico importado é referência",
      ],
    ],
  };
  writeXlsx(
    [
      dash,
      operationalSheet("Lista crítica", crit),
      operationalSheet("Validação", val),
      stockSheet("Inventário", r),
      receiptsSheet(rec),
      actionSheet("Solicitações", crit),
      actionSheet(
        "Excedentes",
        r.filter((x) => x.excess > 0),
      ),
      substituteSheet(crit),
      auditSheet(),
    ],
    "HSB_Relatorio_" + day(),
  );
}

const seedCodes = new Set(seed.items.map((x) => x.code));
let batchPending = null;
function validDay(d) {
  return (
    typeof d === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(d) &&
    Number.isFinite(Date.parse(d)) &&
    new Date(Date.parse(d)).toISOString().slice(0, 10) === d &&
    d <= day()
  );
}
function actionSheet(name, rows) {
  return {
    name,
    headers: [
      "Código",
      "P12",
      "Descrição oficial",
      "Meta de cobertura",
      "Sistêmico",
      "Físico",
      "Saldo considerado",
      "Data referência",
      "Quantidade sugerida",
      "Substitutos oficiais (S/F)",
      "Outros similares e substitutos (S/F)",
      "Situação no CD",
      "Atenção",
    ],
    widths: [14, 14, 53, 15, 13, 13, 14, 16, 16, 42, 42, 36, 31],
    rows: rows.map((x) => [
      x.code,
      x.p12,
      x.name,
      x.target,
      x.s,
      x.f,
      x.stock,
      x.decisionDate,
      name === "Solicitações" ? x.shortage : x.excess,
      subsText(x),
      subsText(x, true),
      substituteRisk(itemSubstitutes(x.code)),
      !state.settings.confirmed
        ? "Premissas não confirmadas; validar antes de agir"
        : x.staleDecision
          ? "Saldo considerado vencido/sem data; validar antes de agir"
          : "Revisar equivalência, unidade e contagem",
    ]),
  };
}
function substituteSheet(rows, name = "Substitutos críticos") {
  return {
    name,
    headers: [
      "Código principal",
      "Descrição principal",
      "Código relacionado",
      "P12 relacionado",
      "Descrição relacionada",
      "Apresentação / unidade",
      "Tipo de vínculo",
      "Situação no CD",
      "Saldo sistêmico",
      "Data sistêmica",
      "Registro sistêmico BRT",
      "Origem sistêmica",
      "Quantidade física",
      "Data física",
      "Registro físico BRT",
      "Origem físico",
    ],
    freezeCode: true,
    widths: [15, 46, 15, 15, 46, 20, 29, 40, 18, 16, 22, 21, 18, 16, 22, 20],
    rows: rows.flatMap((x) => itemSubstitutes(x.code).entries.map(({ code, kind, item, system, physical }) => [
      x.code, x.name, code, item?.p12, item?.name || "Código sem cadastro", stockPresentation(item), substituteKinds[kind],
      system > 0 ? substituteRisk({ official: kind === "official", other: kind !== "official" }) : system === null ? "Sem saldo informado" : "",
      system, item?.sd, item?.st ? time(item.st) : null, item?.source, physical, physical === null ? null : item?.fd,
      physical !== null && item?.ft ? time(item.ft) : null, physical === null ? null : item?.fsource,
    ])),
  };
}
let stockPdfSelection = null, stockPdfBusy = false;
function displayStockPdfPreview(result) {
  const output = $("stock-pdf-status");
  const confirmButton = $("stock-pdf-confirm");
  const details = $("stock-pdf-codes");
  output.textContent = `${br(result.date)} · ${result.pages} páginas conferidas · ${result.items} saldos no PDF. ${result.changed} terão novo valor, ${result.preserved ?? 0} saldos de códigos ausentes serão mantidos e ${result.newCodes} códigos serão incluídos.` +
    (result.reportedAt ? ` Emitido em ${time(result.reportedAt)}.` : "") +
    (result.officialCatalogRestored ? ` O cadastro SLO recuperará também ${result.officialCatalogRestored} códigos sem saldo no PDF.` : "") +
    (result.already ? " Este exato PDF já foi gravado." :
      result.dateRestriction ? ` ${result.dateRestriction}` :
      result.replacement ? (result.canReplace ? " Correção desta data: a versão anterior ficará no backup." :
        " Sua conta precisa da permissão de restaurar backups para corrigir a importação.") : "") +
    (result.incomplete.length ? " Há códigos sem descrição. Corrija o relatório antes de gravar." : "");
  const changes = $("stock-pdf-changes");
  const balances = result.balanceChanges ?? [];
  changes.querySelector("summary").textContent = `Ver alterações de saldo (${balances.length} de ${result.changed})`;
  changes.querySelector("ul").replaceChildren(...balances.map(({ code, name, before, after }) => {
    const item = document.createElement("li");
    item.textContent = `${code} · ${name} · ${before === null ? "Sem saldo" : fmt(before)} → ${fmt(after)}`;
    return item;
  }));
  changes.hidden = !balances.length;
  details.replaceChildren(...result.unknown.map(({ code, name }) => {
    const item = document.createElement("li");
    item.textContent = code + (name ? " · " + name : " · Sem descrição no PDF");
    return item;
  }));
  details.hidden = !result.newCodes;
  confirmButton.hidden = stockPdfBusy || result.already || Boolean(result.dateRestriction) ||
    (result.replacement && !result.canReplace) || result.incomplete.length > 0;
  confirmButton.textContent = result.replacement ? "Confirmar correção" : "Confirmar saldo sistêmico";
}
async function checkStockPdf(file, apply = false) {
  const output = $("stock-pdf-status");
  if (!file || !output || stockPdfBusy) return;
  if (apply && (!stockPdfSelection || !confirm(
    `${stockPdfSelection.replacement ? "Substituir" : "Registrar"} a posição sistêmica de ${br(stockPdfSelection.date)}? ` +
    (stockPdfSelection.newCodes ? `O cadastro receberá ${stockPdfSelection.newCodes} novos códigos. ` : "") +
    "Os saldos dos códigos ausentes no PDF e o físico dos itens existentes serão preservados.",
  ))) return;
  stockPdfBusy = true;
  if (!apply) stockPdfSelection = null;
  const confirmButton = $("stock-pdf-confirm");
  confirmButton.hidden = true;
  $("stock-pdf-retry").hidden = true;
  $("stock-pdf-codes").hidden = true;
  $("stock-pdf-changes").hidden = true;
  output.textContent = apply ? "Gravando o saldo sistêmico…" : "Conferindo todas as páginas…";
  try {
    const params = apply ? new URLSearchParams({
      apply: "1", revision: stockPdfSelection.revision, digest: stockPdfSelection.digest,
      ...(stockPdfSelection.replacement ? { replace: "1" } : {}),
      ...(stockPdfSelection.newCodes ? { addCodes: "1" } : {}),
    }) : "";
    const response = await hsbFetch("/api/stock-pdf" + (params ? "?" + params : ""), {
      method: "POST", headers: { "Content-Type": "application/pdf", "X-HSB-Request": "1" }, body: file,
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.message || "Não foi possível processar o PDF.");
    if (apply) {
      stockPdfSelection = null;
      sessionStorage.setItem("cyara:stock-pdf-confirmed", `${result.pages} páginas e ${result.items} saldos gravados no sistêmico.`);
      if (window.parent !== window) window.parent.postMessage({ type: "cyara:state-saved" }, location.origin);
      location.reload();
      return;
    }
    stockPdfSelection = { ...result, file };
    stockPdfBusy = false;
    if ($("stock-pdf-confirm")) displayStockPdfPreview(stockPdfSelection);
  } catch (error) {
    stockPdfSelection = null;
    if ($("stock-pdf-status")) $("stock-pdf-status").textContent = error.message;
    const retry = $("stock-pdf-retry");
    if (retry) {
      retry.hidden = false;
      retry.onclick = () => checkStockPdf(file);
    }
  } finally {
    stockPdfBusy = false;
  }
}
function stockPdfPanel(compact = false) {
  if (!hasAccess("inventory.write")) return "";
  const message = sessionStorage.getItem("cyara:stock-pdf-confirmed") || "";
  sessionStorage.removeItem("cyara:stock-pdf-confirmed");
  return `<section class="${compact ? "stock-pdf-compact" : "panel"}">${compact ? "" : "<h2>Saldo sistêmico diário</h2><p>Confira a data, o total de páginas e os saldos antes de gravar.</p>"}
    <label class="stock-file-action stock-file-pdf native-upload">
      ${stockFileLabel("pdf", "Importar PDF do saldo sistêmico", "PDF · Posição diária")}
      <input id="stock-pdf-file" aria-label="Importar PDF do saldo sistêmico" type="file" accept="application/pdf,.pdf" onchange="checkStockPdf(this.files[0]);this.value=''">
    </label>
    <p id="stock-pdf-status" role="status">${esc(message)}</p>
    <details id="stock-pdf-changes" hidden><summary></summary><ul></ul></details>
    <ul id="stock-pdf-codes" hidden></ul>
    <button type="button" id="stock-pdf-retry" class="btn" hidden>Revisar o mesmo PDF</button>
    <button type="button" id="stock-pdf-confirm" class="btn primary" hidden onclick="checkStockPdf(stockPdfSelection?.file,true)">Confirmar saldo sistêmico</button></section>`;
}
let pdfRelatedReport = null, pdfRelatedSearch = "", pdfRelatedFilter = "all", pdfRelatedPage = 1, pdfRelatedBusy = false, pdfRelatedStatus = "";
function pdfRelatedRows() {
  const search = norm(pdfRelatedSearch.trim());
  return (pdfRelatedReport?.items ?? []).filter((row) => {
    const related = itemSubstitutes(row.code);
    return (!search || [row.code, row.name, map.get(row.code)?.name, ...related.entries.map((entry) => entry.code)].some((text) => norm(text).includes(search))) &&
      (pdfRelatedFilter !== "cd" || related.official > 0) && (pdfRelatedFilter !== "mapped" || related.entries.length > 0) &&
      (pdfRelatedFilter !== "unmapped" || related.entries.length === 0);
  });
}
function pdfRelatedResults() {
  if (!pdfRelatedReport) return "";
  const rows = pdfRelatedRows(), pageSize = 25;
  return `<p role="status">${rows.length} códigos neste filtro · Página ${pdfRelatedPage} de ${Math.max(1, Math.ceil(rows.length / pageSize))}</p>
    <ul class="pdf-related-results">${rows.slice((pdfRelatedPage - 1) * pageSize, pdfRelatedPage * pageSize).map((row) => {
      const item = map.get(row.code);
      return `<li><strong>${esc(row.code)} · ${esc(item?.name || row.name || "Material sem descrição")}</strong>
        <small>Saldo no arquivo ${preciseQty.format(row.balance)}${row.unit ? " · " + esc(row.unit) : ""}</small>
        <small>Sistêmico no Cyara ${esc(item?.s == null ? "Sem saldo" : preciseQty.format(item.s))}${!item ? " · Código sem cadastro" : ""}</small>
        ${substituteRiskTag(row.code)}${subsHtml(row, { showEmpty: true })}</li>`;
    }).join("")}</ul>
    <div class="actions"><button type="button" class="btn" onclick="changePdfRelatedPage(-1)" ${pdfRelatedPage === 1 ? "disabled" : ""}>Anterior</button>
      <button type="button" class="btn" onclick="changePdfRelatedPage(1)" ${pdfRelatedPage * pageSize >= rows.length ? "disabled" : ""}>Próxima</button></div>`;
}
function changePdfRelatedPage(offset) {
  pdfRelatedPage = Math.max(1, pdfRelatedPage + offset);
  $("pdf-related-results").innerHTML = pdfRelatedResults();
}
async function readPdfRelated(input) {
  const file = input.files[0];
  if (!file || pdfRelatedBusy) return;
  pdfRelatedBusy = true;
  pdfRelatedStatus = "Consultando todos os códigos do PDF…";
  $("pdf-related-status").textContent = pdfRelatedStatus;
  try {
    const response = await hsbFetch("/api/stock-pdf?purpose=lookup", { method: "POST",
      headers: { "Content-Type": "application/pdf", "X-HSB-Request": "1" }, body: file, signal: AbortSignal.timeout(45000) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(result.message || "Não foi possível consultar o PDF.");
    if (dirty || failed) throw Error("Aguarde a sincronização do estoque e consulte novamente.");
    await reloadOperationalState();
    index();
    pdfRelatedReport = result;
    pdfRelatedSearch = "";
    pdfRelatedFilter = "all";
    pdfRelatedPage = 1;
    const matched = result.items.filter((row) => itemSubstitutes(row.code).entries.length).length;
    pdfRelatedStatus = `${result.pages} páginas · ${result.items.length} códigos · ${matched} com vínculo no catálogo. Saldos consultados no Cyara agora.`;
  } catch (error) {
    pdfRelatedStatus = error.message;
  } finally {
    pdfRelatedBusy = false;
    input.value = "";
    if (current === "reports") render();
  }
}
const resupplyLabels = { unknown: "Saldo sistêmico a confirmar", mismatch: "O PDF e o Cyara divergem sobre a falta", stock: "Já tem saldo sistêmico", physical: "O próprio item tem físico",
  cd: "Possível bloqueio no CD", similar: "Similar ou substituto com saldo", "unknown-related": "Saldo de substituto a confirmar",
  unmapped: "Sem vínculo no catálogo", zero: "Zerado nos vínculos cadastrados" };
const resupplyKey = "cyara:resupply:" + (window.hsbBoot.account?.user?.id || "bootstrap");
let resupplyReport = null, resupplyEntries = {}, resupplyFilter = "queue", resupplySearch = "", resupplyPage = 1;
let resupplyBusy = false, resupplyFeedback = "";
try {
  const stored = JSON.parse(sessionStorage.getItem(resupplyKey) || "null");
  if (Array.isArray(stored?.report?.items) && stored.report.items.length <= 15000) {
    resupplyReport = stored.report;
    resupplyEntries = stored.entries ?? {};
  }
} catch {}
function storeResupply() {
  try { sessionStorage.setItem(resupplyKey, JSON.stringify({ report: resupplyReport, entries: resupplyEntries })); }
  catch { setResupplyFeedback("A lista ficou disponível nesta tela. Exporte o pedido antes de fechar a aba."); }
}
function setResupplyFeedback(message) {
  resupplyFeedback = message;
  if ($("resupply-feedback")) $("resupply-feedback").textContent = message;
}
function resupplyRows() {
  return (resupplyReport?.items ?? []).map((source) => {
    const item = map.get(source.code), related = itemSubstitutes(source.code);
    const situation = resupplyStatus(item, related, source.balance);
    const eligible = item?.s === 0 && source.balance === 0;
    const evidence = JSON.stringify([item?.s, item?.st, item?.f, item?.ft,
      related.entries.map((entry) => [entry.code, entry.kind, entry.system, entry.item?.st, entry.physical, entry.item?.ft])]);
    return { ...source, name: item?.name || source.name, item, related, situation, eligible, evidence };
  });
}
function changeResupplyPage(offset) {
  resupplyPage = Math.max(1, resupplyPage + offset);
  $("resupply-results").innerHTML = resupplyResults();
}
function resupplyResults() {
  const all = resupplyRows(), query = norm(resupplySearch.trim());
  const filtered = all.filter((row) => {
    const picked = resupplyEntries[row.code]?.reviewed;
    const included = resupplyFilter === "all" || (resupplyFilter === "queue" && row.eligible) ||
      (resupplyFilter === "cd" && row.eligible && row.related.official > 0) ||
      (resupplyFilter === "selected" && picked) || resupplyFilter === row.situation;
    return included && (!query || norm([row.code, row.name, ...row.related.entries.map((entry) => entry.code)].join(" ")).includes(query));
  });
  const pageSize = 25;
  return `<p role="status">${filtered.length} códigos neste filtro · Página ${resupplyPage} de ${Math.max(1, Math.ceil(filtered.length / pageSize))}</p>
    <ul class="pdf-related-results">${filtered.slice((resupplyPage - 1) * pageSize, resupplyPage * pageSize).map((row) => {
      const choice = resupplyEntries[row.code] ?? {};
      const reviewed = choice.reviewed === row.evidence;
      return `<li data-resupply-code="${esc(row.code)}"><strong>${esc(row.code)} · ${esc(row.name)}</strong>
        <small>${row.unit ? esc(row.unit) + " · " : ""}Saldo no PDF ${preciseQty.format(row.balance)} · Sistêmico no Cyara ${row.item?.s == null ? "Sem saldo" : preciseQty.format(row.item.s)}</small>
        <small class="${row.situation === "cd" ? "substitute-risk" : "substitute-info"}">${resupplyLabels[row.situation]}</small>
        ${row.situation !== "cd" && row.eligible && row.related.official ? substituteRiskTag(row.code) : ""}
        ${row.item?.f > 0 ? `<small>Físico do item ${preciseQty.format(row.item.f)}</small>` : ""}
        ${subsHtml(row, { showEmpty: true })}
        ${choice.reviewed && !reviewed ? `<small class="substitute-risk">O estoque mudou desde a revisão. Confira novamente.</small>
          <button class="btn" type="button" onclick="editResupply('${esc(row.code)}','reviewed',false);changeResupplyPage(0)">Remover do pedido</button>` : ""}
        ${row.eligible ? `<div class="resupply-form"><label>Quantidade a pedir<input type="number" inputmode="decimal" min="0" step="any" value="${esc(choice.quantity ?? "")}" oninput="editResupply('${esc(row.code)}','quantity',this.value)"></label>
          <label>Observação <span class="muted">(opcional)</span><input maxlength="160" value="${esc(choice.note ?? "")}" oninput="editResupply('${esc(row.code)}','note',this.value)"></label>
          <label class="attention-check"><input type="checkbox" ${reviewed ? "checked" : ""} onchange="editResupply('${esc(row.code)}','reviewed',this.checked)"> Revisado para pedir</label></div>` : ""}</li>`;
    }).join("") || '<li>Nenhum código neste filtro.</li>'}</ul>
    <div class="actions"><button type="button" class="btn" onclick="changeResupplyPage(-1)" ${resupplyPage === 1 ? "disabled" : ""}>Anterior</button>
      <button type="button" class="btn" onclick="changeResupplyPage(1)" ${resupplyPage * pageSize >= filtered.length ? "disabled" : ""}>Próxima</button></div>`;
}
function editResupply(code, field, value) {
  const choice = resupplyEntries[code] ??= {};
  if (field === "reviewed") choice.reviewed = value ? resupplyRows().find((row) => row.code === code)?.evidence : null;
  else choice[field] = value;
  storeResupply();
  if (field === "reviewed" && $("resupply-selected-count")) $("resupply-selected-count").textContent = Object.values(resupplyEntries).filter((row) => row.reviewed).length;
}
async function loadResupply(input) {
  const file = input.files[0];
  if (!file || resupplyBusy) return;
  resupplyBusy = true;
  input.disabled = true;
  setResupplyFeedback("Lendo o PDF organizado e consultando os saldos…");
  try {
    const response = await hsbFetch("/api/stock-pdf?purpose=lookup", { method: "POST",
      headers: { "Content-Type": "application/pdf", "X-HSB-Request": "1" }, body: file, signal: AbortSignal.timeout(45000) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(result.message || "Não foi possível ler a lista de resuprimentos.");
    if (current !== "resupply") return;
    if (dirty || failed || operationalSaving) throw Error("Aguarde a sincronização do estoque e tente novamente.");
    await reloadOperationalState();
    index();
    const inReport = new Set(result.items.map(({ code }) => code));
    resupplyEntries = Object.fromEntries(Object.entries(resupplyEntries).filter(([code]) => inReport.has(code)));
    resupplyReport = result;
    resupplySearch = "";
    resupplyFilter = "queue";
    resupplyPage = 1;
    setResupplyFeedback(`${result.pages} páginas · ${result.items.length} códigos lidos. A fila usa o saldo sistêmico atual do Cyara.`);
    storeResupply();
  } catch (error) { setResupplyFeedback(error.message); }
  finally {
    resupplyBusy = false;
    input.value = "";
    if (current === "resupply") render();
  }
}
async function refreshResupply(exportRequest = false) {
  if (resupplyBusy || operationalSaving || dirty || failed) return;
  resupplyBusy = true;
  setResupplyFeedback("Atualizando os saldos antes da revisão…");
  render();
  try {
    await reloadOperationalState();
    index();
    if (!exportRequest) return setResupplyFeedback("Saldos atualizados. Confira os itens que precisam de nova revisão.");
    const rows = resupplyRows().filter((row) => resupplyEntries[row.code]?.reviewed);
    if (!rows.length) throw Error("Marque Revisado para pedir nos itens que deseja incluir.");
    const changed = rows.filter((row) => !row.eligible || row.evidence !== resupplyEntries[row.code].reviewed);
    if (changed.length) throw Error(`Revise novamente os códigos com saldo alterado: ${changed.slice(0, 8).map((row) => row.code).join(", ")}.`);
    const missing = rows.filter((row) => !(asNum(resupplyEntries[row.code].quantity) > 0) || !invoiceQuantity(asNum(resupplyEntries[row.code].quantity)));
    if (missing.length) throw Error(`Informe a quantidade a pedir nos códigos ${missing.slice(0, 8).map((row) => row.code).join(", ")}.`);
    const summary = { name: "Pedido de resuprimento", headers: ["Código", "Descrição", "Unidade", "Sistêmico atual", "Físico atual", "Quantidade a pedir", "Situação", "Observação", "Referência sistêmica", "Data/hora do saldo"],
      rows: rows.map((row) => [row.code, row.name, row.unit || stockPresentation(row.item), row.item.s,
        row.item.f === 0 && row.item.fsource === null ? null : row.item.f, asNum(resupplyEntries[row.code].quantity),
        resupplyLabels[row.situation], resupplyEntries[row.code].note, row.item.sd, row.item.st ? time(row.item.st) : null]) };
    writeXlsx([summary, substituteSheet(rows, "Similares e substitutos")], "Cyara_Resuprimentos_" + day());
    setResupplyFeedback(`Pedido preparado com ${rows.length} materiais.`);
  } catch (error) { setResupplyFeedback(error.message); }
  finally {
    resupplyBusy = false;
    if (current === "resupply") render();
  }
}
function resupplyView() {
  const rows = resupplyRows();
  const zero = rows.filter((row) => row.eligible).length;
  const selected = rows.filter((row) => resupplyEntries[row.code]?.reviewed).length;
  return heading("Estoque", "Resuprimentos", "Confira os códigos zerados, verifique os similares e prepare o pedido ao CD.") +
    `<section class="panel pdf-related-panel"><label class="stock-file-action native-upload">
      ${stockFileLabel("pdf", "Carregar PDF de resuprimentos", "Lista de estoque organizado")}
      <input id="resupply-file" type="file" aria-label="Carregar PDF de resuprimentos" accept="application/pdf,.pdf" onchange="loadResupply(this)" ${resupplyBusy ? "disabled" : ""}></label>
      <p id="resupply-feedback" role="status">${esc(resupplyFeedback)}</p>
      ${resupplyReport ? `<p>${br(resupplyReport.date)} · ${zero} códigos zerados no PDF e no Cyara · <span id="resupply-selected-count">${selected}</span> marcados para pedir</p>
        <div class="toolbar"><input type="search" aria-label="Pesquisar resuprimentos" placeholder="Código, nome ou código similar" value="${esc(resupplySearch)}" oninput="resupplySearch=this.value;resupplyPage=1;changeResupplyPage(0)">
        <select aria-label="Filtrar resuprimentos" onchange="resupplyFilter=this.value;resupplyPage=1;changeResupplyPage(0)">
          ${[["queue", "Zerados no PDF e no Cyara"], ["cd", "Possível bloqueio no CD"], ["selected", "Marcados para pedir"], ["mismatch", "Divergentes"], ["unknown", "Saldo a confirmar"], ["all", "Todos do PDF"]].map(([value, label]) =>
            `<option value="${value}" ${value === resupplyFilter ? "selected" : ""}>${label}</option>`).join("")}</select>
        <button type="button" class="btn" onclick="refreshResupply()" ${resupplyBusy ? "disabled" : ""}>Atualizar saldos</button>
        <button type="button" class="btn primary" onclick="refreshResupply(true)" ${resupplyBusy ? "disabled" : ""}>Baixar pedido de resuprimento</button></div>
        <div id="resupply-results">${resupplyResults()}</div>` : ""}</section>`;
}
function exportPdfRelated() {
  const rows = pdfRelatedRows();
  const summary = { name: "Materiais do PDF", headers: ["Código", "Descrição", "Saldo no PDF", "Data do PDF", "Sistêmico atual", "Vínculos", "Situação no CD"],
    rows: rows.map((row) => {
      const related = itemSubstitutes(row.code);
      return [row.code, row.name, row.balance, pdfRelatedReport.date, map.get(row.code)?.s, related.entries.length, substituteRisk(related)];
    }) };
  writeXlsx([summary, substituteSheet(rows, "Similares e substitutos")], "Cyara_Substitutos_PDF_" + pdfRelatedReport.date);
}
function pdfRelatedPanel() {
  return `<section class="panel pdf-related-panel"><h2>Consultar substitutos pelo PDF</h2><p>Use uma lista de materiais para consultar os vínculos do catálogo e os saldos atuais por código.</p>
    <label class="stock-file-action native-upload">${stockFileLabel("pdf", "Carregar lista de materiais", "PDF · Consulta ao catálogo")}
      <input id="pdf-related-file" type="file" aria-label="Carregar lista de materiais" accept="application/pdf,.pdf" onchange="readPdfRelated(this)" ${pdfRelatedBusy ? "disabled" : ""}></label>
    <p id="pdf-related-status" role="status">${esc(pdfRelatedStatus)}</p>
    ${pdfRelatedReport ? `<div class="toolbar"><input type="search" aria-label="Pesquisar materiais da lista" placeholder="Código ou descrição" value="${esc(pdfRelatedSearch)}" oninput="pdfRelatedSearch=this.value;pdfRelatedPage=1;changePdfRelatedPage(0)">
      <select aria-label="Filtrar materiais da lista" onchange="pdfRelatedFilter=this.value;pdfRelatedPage=1;changePdfRelatedPage(0)">
        ${[["all", "Todos"], ["mapped", "Com similares ou substitutos"], ["cd", "Possível bloqueio no CD"], ["unmapped", "Sem vínculos"]].map(([value, label]) =>
          `<option value="${value}" ${value === pdfRelatedFilter ? "selected" : ""}>${label}</option>`).join("")}</select>
      <button class="btn" type="button" onclick="exportPdfRelated()">Exportar consulta</button></div>
      <div id="pdf-related-results">${pdfRelatedResults()}</div>` : ""}</section>`;
}
function reportsView(rows) {
  const critical = rows.filter((row) => row.critical).length;
  const excess = rows.filter((row) => row.excess > 0).length;
  const reports = [
    ["Estoque e indicadores", "Inventário, recebimentos, auditoria e indicadores em um único arquivo.", "exportAll()", "Baixar relatório completo"],
    ["Sugestões de pedido", `${fmt(critical)} materiais abaixo da meta.`, "exportAction('ask')", "Baixar sugestões"],
    ["Excedentes", `${fmt(excess)} materiais acima da meta.`, "exportAction('return')", "Baixar excedentes"],
    ["Substitutos", "Alternativas cadastradas para materiais da lista crítica.", "exportAction('subs')", "Baixar substitutos"],
  ];
  return heading("Relatórios", "Relatórios Excel", "Escolha o arquivo que você precisa.",
    hasAccess("receipts.import") ? '<button class="btn primary" onclick="openConferenceFile()">Importar espelho do dia</button>' : "") +
    stockPdfPanel() + pdfRelatedPanel() + '<div class="two report-options">' +
    reports.map(([title, detail, action, label]) =>
      `<section class="panel"><h2>${title}</h2><p>${detail}</p>
      <button type="button" class="btn" onclick="${action}">${label}</button></section>`).join("") +
    '</div>';
}
function exportAction(kind) {
  let r = getRows();
  writeXlsx(
    [
      kind === "subs"
        ? substituteSheet(r.filter((x) => x.critical))
        : actionSheet(
            kind === "ask" ? "Solicitações" : "Excedentes",
            r.filter((x) => (kind === "ask" ? x.critical : x.excess > 0)),
          ),
    ],
    "HSB_" + kind + "_" + day(),
  );
}
function batchView() {
  let p = batchPending;
  return (
    heading(
      "04 / Operação",
      "Lançamento em lote",
      "Baixe o modelo, preencha os códigos e use Validar lançamento para revisar antes de salvar.",
    ) +
    `<div class="notice info">Use o código do material. Informe o saldo final de cada item. Deixe um campo vazio para manter o valor atual ou digite zero para zerar o saldo.</div><div class="panel"><h2>1. Adicione os materiais</h2><div class="actions"><input class="file" id="batch-upload" type="file" accept=".xlsx" onchange="loadBatchWorkbook(this)"><button class="btn" onclick="document.getElementById('batch-upload').click()">Carregar planilha preenchida</button><button class="btn" onclick="batchTemplate(false)">Baixar modelo Excel</button><button class="btn" onclick="batchTemplate(true)">Baixar modelo com pendências</button></div><div class="formgrid"><label>Data de referência<input id="batchdate" onchange="invalidateBatchPreview()" type="date" value="${esc(p?.date || day())}" max="${day()}"></label></div><label class="settinglabel" for="batchtext">Cole colunas: Código | Sistêmico | Físico | Consumo semanal | Monitorar</label><textarea id="batchtext" rows="9" placeholder="Código&#9;Sistêmico&#9;Físico&#9;Consumo semanal&#9;Monitorar" oninput="invalidateBatchPreview()">${esc(p?.raw || "")}</textarea><div class="actions" style="margin-top:12px"><button class="btn primary" onclick="previewBatch()">Revisar antes de salvar</button><button class="btn" onclick="batchPending=null;render()">Limpar</button></div><p>Use tabulação (cópia do Excel) ou ponto e vírgula. Quantidades com vírgula decimal são aceitas; não use separador de milhar. Monitorar: Sim, Não ou Auto.</p></div><div id="batchpreview" aria-live="polite">${p ? batchPreview(p) : ""}</div>`
  );
}
function batchTemplate(queue) {
  let rows = queue
    ? getRows()
        .filter((x) => x.validation)
        .map((x) => [x.code, null, null, null, null])
    : [];
  writeXlsx(
    [
      {
        name: "Lançamentos",
        headers: [
          "Código",
          "Sistêmico",
          "Físico",
          "Consumo semanal",
          "Monitorar",
        ],
        rows,
      },
    ],
    "HSB_Modelo_" + (queue ? "Validacao" : "Lancamentos") + "_" + day(),
  );
}
function parseBatch(raw, date) {
  if (!validDay(date)) throw Error("Data inválida ou futura.");
  let lines = raw
      .trim()
      .split(/\r?\n/)
      .filter((x) => x.trim()),
    updates = [],
    errors = [],
    seen = new Set();
  for (let i = 0; i < lines.length; i++) {
    let a = lines[i]
      .split(lines[i].includes("\t") ? "\t" : ";")
      .map((x) => x.trim());
    if (i === 0 && ["codigo", "cod", "codigo material"].includes(norm(a[0])))
      continue;
    if (a.length > 5) {
      errors.push(`Linha ${i + 1}: mais de cinco colunas.`);
      continue;
    }
    let c = a[0],
      x = map.get(c);
    if (!x || seen.has(c)) {
      errors.push(
        `Linha ${i + 1}: código ${c} ${x ? "repetido" : "não cadastrado"}.`,
      );
      continue;
    }
    seen.add(c);
    let u = { code: c };
    for (let j = 1; j <= 3; j++)
      if (a[j]) {
        let v = asNum(a[j]);
        if (v === null || v < 0 || v > Number.MAX_SAFE_INTEGER) {
          errors.push(
            `Linha ${i + 1}: quantidade inválida na coluna ${j + 1}.`,
          );
          continue;
        }
        u[["s", "f", "manual"][j - 1]] = v;
      }
    if (a[4]) {
      let m = { sim: "Sim", nao: "Não", auto: "Auto" }[norm(a[4])];
      if (!m) errors.push(`Linha ${i + 1}: monitoramento inválido.`);
      else u.monitor = m;
    }
    if (("s" in u && x.sd && date < x.sd) || ("f" in u && x.fd && date < x.fd))
      errors.push(
        `Linha ${i + 1}: data anterior ao registro existente de ${c}.`,
      );
    if (Object.keys(u).length > 1) updates.push(u);
  }
  if (errors.length)
    throw Error(
      errors.slice(0, 15).join("\n") +
        (errors.length > 15 ? `\nMais ${errors.length - 15} erros.` : ""),
    );
  if (!updates.length) throw Error("Nenhuma alteração informada.");
  return updates;
}
function batchPreview(p) {
  return `<div class="panel" style="margin-top:16px"><h2>2. Revise ${p.updates.length} códigos</h2><p>Data de referência: ${br(p.date)}. ${p.updates.length > 20 ? "A prévia mostra os primeiros 20 códigos. A confirmação grava todos os códigos validados." : "Confira os valores antes de gravar."}</p>${table(
    [
      "Código",
      "Descrição",
      "Sistêmico novo",
      "Físico novo",
      "Consumo novo",
      "Monitorar",
    ],
    p.updates
      .slice(0, 20)
      .map(
        (u) =>
          `<tr><td>${esc(u.code)}</td><td>${esc(map.get(u.code).name)}</td><td>${fmt(u.s)}</td><td>${fmt(u.f)}</td><td>${fmt(u.manual)}</td><td>${esc(u.monitor || "—")}</td></tr>`,
      )
      .join(""),
  )}<div class="actions" style="margin-top:12px"><button class="btn primary" onclick="commitBatch()">Confirmar ${p.updates.length} alterações</button></div></div>`;
}
function invalidateBatchPreview() {
  if (batchPending) $("batchpreview").textContent = "Dados alterados. Revise novamente antes de salvar.";
  batchPending = null;
}
function previewBatch() {
  let raw = $("batchtext").value,
    date = $("batchdate").value;
  try {
    batchPending = { raw, date, updates: parseBatch(raw, date) };
    $("batchpreview").innerHTML = batchPreview(batchPending);
  } catch (e) {
    batchPending = null;
    $("batchpreview").innerHTML =
      `<div class="notice" style="white-space:pre-wrap;margin-top:16px">${esc(e.message)}</div>`;
  }
}
async function commitBatch() {
  if (dirty) return;
  if (failed) {
    toast("Recarregue o estoque antes de fazer novos lançamentos.");
    return;
  }
  if (!batchPending) return;
  try {
    let date = $("batchdate").value,
      raw = $("batchtext").value;
    if (date !== batchPending.date || raw !== batchPending.raw)
      throw Error("Os dados mudaram. Valide novamente.");
    let updates = parseBatch(raw, date),
      at = stamp();
    for (let u of updates) {
      let x = map.get(u.code),
        before = {
          s: x.s,
          f: x.f,
          sd: x.sd,
          fd: x.fd,
          manual: x.manual,
          monitor: x.monitor,
        };
      if ("s" in u) {
        x.s = u.s;
        x.sd = date;
        x.st = at;
        x.source = "Manual";
        x.sCountDay = date;
      }
      if ("f" in u) {
        x.f = u.f;
        x.fd = date;
        x.ft = at;
        x.fsource = "Manual";
        x.fCountDay = date;
      }
      if ("manual" in u) x.manual = u.manual;
      if ("monitor" in u) x.monitor = u.monitor;
      state.audit.push({
        at,
        action: "Lançamento em lote",
        code: x.code,
        detail: JSON.stringify({
          antes: before,
          depois: {
            s: x.s,
            f: x.f,
            sd: x.sd,
            fd: x.fd,
            manual: x.manual,
            monitor: x.monitor,
          },
        }),
      });
    }
    await save().then((saved) => {
      if (current !== "batch") return;
      if (!saved) {
        $("batchpreview").textContent = "O servidor não confirmou a gravação. Confira a sincronização.";
        return;
      }
      batchPending = null;
      render();
      $("batchpreview").textContent = `${updates.length} códigos atualizados com sucesso.`;
    });
  } catch (e) {
    toast(e.message);
  }
}

// Preparação local de e-mail NS — sem envio nem mutação de estoque.
let emailDraft = null,
  emailSeq = 0,
  emailError = "",
  emailBusy = false,
  emailPriorities = new Map(),
  emailSearch = "",
  emailOnly = "selected",
  emailPartial = false,
  emailCounts = true;
function emailNF(r) {
  if (r.receivingMode) return r.invoiceReference ?? (r.invoiceLines ?? []).map((line) => line.number).join(" · ");
  let v = String(r.unit ?? "").trim();
  return /^\d{6,}$/.test(v)
    ? v.replace(/\B(?=(\d{3})+(?!\d))/g, ".")
    : /^\d{1,3}(?:\.\d{3})+$/.test(v)
      ? v
      : "";
}
function emailOFR(r) {
  if (r.conference && r.confirmed === 0) return "Não atendido";
  let t = r.conference ? "" : norm(r.ofr).trim(),
    n = receiptStatus(r);
  return t === "nao atendido"
    ? "Não atendido"
    : t === "parcialmente atendido"
      ? "Parcialmente atendido"
      : n === "Não atendido"
        ? "Não atendido"
        : n === "Parcial"
          ? "Parcialmente atendido"
          : null;
}
function emailMismatch(r) {
  let t = r.conference ? "" : norm(r.ofr).trim(),
    n = receiptStatus(r);
  return (
    (t === "nao atendido" && n !== "Não atendido") ||
    (t === "parcialmente atendido" && n !== "Parcial") ||
    (t === "ok" && ["Não atendido", "Parcial", "Sem confirmação"].includes(n))
  );
}
let projection;
function emailProjected(p) {
  const reference = getRows();
  if (p.saved) return reference;
  if (projection?.file === p && projection.base === reference)
    return projection.rows;
  const plan = planReceipts(state.items, state.receipts, p.recs, stamp(), { physicalOnly: true });
  const rows = reference.map((item) =>
    plan.changed.has(item.code) ? derive(plan.changed.get(item.code)) : item,
  );
  projection = { file: p, base: reference, rows };
  return rows;
}
function emailHistory(p) {
  let a = new Map();
  for (let r of state.receipts)
    if (r.day <= p.date) a.set(receiptIdentity(r), r);
  for (let r of p.recs) a.set(receiptIdentity(r), r);
  let counts = new Map();
  for (let r of a.values())
    if (emailOFR(r) === "Não atendido" && !emailMismatch(r))
      counts.set(r.code, (counts.get(r.code) || 0) + 1);
  return counts;
}
function emailPrepare(p) {
  const rows = emailProjected(p);
  emailDraft = p;
  emailPriorities = new Map();
  emailSearch = "";
  emailOnly = "selected";
  for (let x of rows)
    if (x.critical)
      emailPriorities.set(x.code, x.stock === 0 ? "urgent" : "critical");
  emailError = "";
  render();
}
async function emailLoad(f) {
  const event = $("receipt-event")?.value.trim() || "principal";
  if (!f) return;
  let seq = ++emailSeq;
  emailBusy = true;
  emailError = "";
  render();
  try {
    let p = await readManobra(f, event);
    await refreshMirrorAttention();
    if (seq !== emailSeq || current !== "email") return;
    emailBusy = false;
    emailPrepare(p);
  } catch (e) {
    if (seq !== emailSeq || current !== "email") return;
    emailBusy = false;
    emailError = e.message;
    render();
  }
}
function emailDocumentRows() {
  if (!emailDraft) return [];
  return emailDraft.recs.flatMap((row) => {
    if (!row.receivingMode) return [row];
    const notes = row.invoiceLines ?? [];
    const perNote = notes.map((line) => ({ ...row, requested: line.expected, confirmed: line.confirmed, invoiceReference: line.number, documentSource: "NF" }));
    if (row.receivingMode === "invoice" || row.invoiceOnly) return perNote;
    if (notes.length && (row.requested === null || row.requested === invoiceSum(notes, "expected"))) return perNote;
    return [...perNote, { ...row, invoiceReference: "", documentSource: "Espelho" }];
  });
}
function emailRows() {
  const a = emailDocumentRows().filter(
    (r) =>
      emailOFR(r) === "Não atendido" ||
      (emailPartial && emailOFR(r) === "Parcialmente atendido"),
  );
  return a.sort(
    (a, b) =>
      Number(!!emailNF(b)) - Number(!!emailNF(a)) ||
      a.name.localeCompare(b.name, "pt-BR"),
  );
}
function emailColumns() {
  return ["Código", "Descrição", "Nota Fiscal", ...(emailDraft.mode ? ["Origem"] : []), "OFR"];
}
function emailRowValues(row) {
  return [row.code, row.name, emailNF(row), ...(emailDraft.mode ? [row.documentSource ?? "Espelho"] : []), emailOFR(row)];
}
function emailSelected() {
  if (!emailDraft) return [];
  let byCode = new Map(emailProjected(emailDraft).map((x) => [x.code, x]));
  return [...emailPriorities]
    .filter(([c, v]) => v !== "none" && byCode.has(c))
    .map(([c, v]) => ({ ...byCode.get(c), priority: v }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}
function emailSubject() {
  return emailDraft
    ? "Formulário NS da manobra do dia " + br(emailDraft.date)
    : "";
}
function emailSubstitutionGroups(rows, selected) {
  return [...new Map([...rows, ...selected].map((row) => [row.code, row.name]))]
    .map(([code, name]) => ({ code, name, ...itemSubstitutes(code) }))
    .filter((group) => group.entries.length);
}
const emailSubstituteHeading = "Similares e substitutos para revisar com o CD";
let substituteReadAt = stamp();
const emailSubstituteContext = () => `Posição do Cyara consultada em ${time(substituteReadAt)}. Confira apresentação e unidade. Substituto oficial com saldo sistêmico pode impedir o envio automático.`;
const emailSubstituteTitle = (group) => `${group.code} · ${group.name}${substituteRisk(group) ? " · " + substituteRisk(group) : ""}`;
function emailBody() {
  let rows = emailRows(),
    sel = emailSelected(),
    hist = emailHistory(emailDraft),
    line = (x) =>
      `${esc(x.code)} - ${esc(x.name)}${emailCounts && (hist.get(x.code) || 0) >= 2 ? " - " + hist.get(x.code) + " MANOBRAS NÃO ATENDIDAS (HISTÓRICO REGISTRADO)" : ""}`,
    section = (label, priority) =>
      `<p style="margin:22px 0 5px;font-family:Arial,sans-serif;font-size:14px;font-weight:bold;color:${priority === "urgent" ? "#68480f" : "#153650"};background-color:${priority === "urgent" ? "#f7edda" : "#eaf1f7"};padding:6px 8px">${label}</p>${
        sel
          .filter((x) => x.priority === priority)
          .map(
            (x) =>
              `<p style="margin:0 0 3px;font-family:Arial,sans-serif;font-size:13px;color:#21364a;font-weight:bold">${line(x)}</p>`,
          )
          .join("") ||
        '<p style="margin:0;font-family:Arial,sans-serif;font-size:13px;color:#444">Nenhum item selecionado.</p>'
      }`,
    cell =
      "border:1px solid #c1cdd8;padding:6px 8px;vertical-align:middle;font-family:Arial,sans-serif;font-size:12px;";
  const columns = emailColumns();
  const groups = emailSubstitutionGroups(rows, sel);
  const substitutions = groups.length ? `<h3 style="margin:22px 0 5px;font-size:14px;color:#193347">${emailSubstituteHeading}</h3>
    <p>${esc(emailSubstituteContext())}</p>${groups.map((group) => `<p style="margin:12px 0 4px"><strong>${esc(emailSubstituteTitle(group))}</strong></p>
    <ul style="margin:0 0 8px;padding-left:22px">${group.entries.map((entry) => `<li>${esc(substituteText(entry))}</li>`).join("")}</ul>`).join("")}` : "";
  return `<div style="font-family:Arial,sans-serif;color:#222;font-size:13px"><p style="font-weight:bold;margin:0 0 7px;color:#222">Lista de materiais não atendidos${emailPartial ? " e parcialmente atendidos" : ""}:</p><table border="1" cellpadding="5" cellspacing="0" style="border-collapse:collapse;width:100%;table-layout:auto;border:1px solid #c1cdd8"><thead><tr>${columns.map((h) => `<th style="${cell}position:static;background:#eaf1f7;color:#153650;text-align:center;font-weight:bold">${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${emailRowValues(r).map((value, index) => `<td style="${cell}${index === 1 ? "" : "text-align:center"}">${esc(value)}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${columns.length}" style="${cell}">Nenhum item não atendido.</td></tr>`}</tbody></table>${section("LISTA CRÍTICA URGENTE!", "urgent")}${section("LISTA CRÍTICA - 2", "critical")}${substitutions}</div>`;
}
function emailPlain() {
  const rows = emailRows();
  let sel = emailSelected(),
    h = emailHistory(emailDraft),
    line = (x) =>
      `${x.code} - ${x.name}${emailCounts && (h.get(x.code) || 0) >= 2 ? " - " + h.get(x.code) + " MANOBRAS NÃO ATENDIDAS (HISTÓRICO REGISTRADO)" : ""}`;
  const groups = emailSubstitutionGroups(rows, sel);
  return [
    "Lista de materiais não atendidos" +
      (emailPartial ? " e parcialmente atendidos" : "") +
      ":",
    emailColumns().join("\t"),
    ...rows.map((r) => emailRowValues(r).join("\t")),
    "",
    "LISTA CRÍTICA URGENTE!",
    ...sel.filter((x) => x.priority === "urgent").map(line),
    "",
    "LISTA CRÍTICA - 2",
    ...sel.filter((x) => x.priority === "critical").map(line),
    ...(groups.length ? ["", emailSubstituteHeading, emailSubstituteContext(),
      ...groups.flatMap((group) => ["", emailSubstituteTitle(group), ...group.entries.map((entry) => "- " + substituteText(entry))])] : []),
  ].join("\n");
}
function emailChoice(c, v) {
  if (!map.has(c) || !["none", "urgent", "critical"].includes(v)) return;
  emailPriorities.set(c, v);
  emailRefresh(false);
}
function emailAdd() {
  let c = $("email-code").value.trim();
  if (!map.has(c)) {
    toast(
      "Código não localizado no cadastro oficial. Use código de material, não P12.",
    );
    return;
  }
  emailPriorities.set(c, $("email-level").value);
  $("email-code").value = "";
  emailOnly = "selected";
  $("email-filter").value = emailOnly;
  emailSearch = "";
  $("email-search").value = "";
  emailRefresh(true);
}
function emailReset() {
  if (!emailDraft) return;
  if (
    !confirm(
      "Repor a seleção automática? Alterações manuais da lista deste e-mail serão descartadas.",
    )
  )
    return;
  emailPrepare(emailDraft);
}
function emailSelectTable() {
  let p = emailDraft,
    rows = emailProjected(p),
    q = norm(emailSearch.trim()),
    h = emailHistory(p);
  let a = rows.filter(
    (x) =>
      (emailOnly === "all" ||
        (emailPriorities.get(x.code) || "none") !== "none") &&
      (!q || norm(x.code + " " + x.p12 + " " + x.name).includes(q)),
  );
  a.sort(
    (x, y) =>
      Number((emailPriorities.get(y.code) || "none") !== "none") -
        Number((emailPriorities.get(x.code) || "none") !== "none") ||
      x.name.localeCompare(y.name, "pt-BR"),
  );
  return (
    `<p class="muted">${fmt(a.length)} materiais encontrados${a.length > 100 ? " · mostrando os primeiros 100; refine a pesquisa" : ""}.</p>` +
    table(
      [
        "Código",
        "Descrição",
        "Sistêmico",
        "Físico",
        "Meta",
        "Situação",
        "Faltas registradas",
        "Classificação no e-mail",
      ],
      a
        .slice(0, 100)
        .map(
          (x) =>
            `<tr><td class="code">${esc(x.code)}</td><td class="name">${esc(x.name)}${substituteRiskTag(x.code)}${subsHtml(x)}</td><td class="num">${fmt(x.s)}</td><td class="num">${fmt(x.f)}</td><td class="num">${fmt(x.target)}</td><td>${tags(x)}${x.staleDecision ? '<div class="muted">Saldo a validar</div>' : ""}</td><td class="num">${h.get(x.code) || 0}</td><td><select aria-label="Classificação ${esc(x.code)}" onchange="emailChoice('${esc(x.code)}',this.value)">${[
              ["none", "Não incluir"],
              ["urgent", "Urgente"],
              ["critical", "Crítica 2"],
            ]
              .map(
                ([v, l]) =>
                  `<option value="${v}" ${(emailPriorities.get(x.code) || "none") === v ? "selected" : ""}>${l}</option>`,
              )
              .join("")}</select></td></tr>`,
        )
        .join(""),
    )
  );
}
function emailRefresh(tableToo = true) {
  if (!$("email-preview")) return;
  let a = emailSelected();
  $("email-preview").innerHTML = emailBody();
  $("email-summary").textContent =
    `${emailRows().length} linhas na tabela · ${a.filter((x) => x.priority === "urgent").length} urgentes · ${a.filter((x) => x.priority === "critical").length} crítica 2`;
  if (tableToo) $("email-selection").innerHTML = emailSelectTable();
}
async function emailCopy(kind) {
  if (!emailDraft) return;
  let text = kind === "subject" ? emailSubject() : emailPlain(),
    html = kind === "body" ? emailBody() : null;
  try {
    if (
      html &&
      navigator.clipboard?.write &&
      typeof ClipboardItem !== "undefined"
    ) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([text], { type: "text/plain" }),
        }),
      ]);
      toast("E-mail formatado copiado. Cole no corpo do Outlook.");
      return;
    }
    if (!html && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      toast("Copiado.");
      return;
    }
  } catch {}
  if (html) {
    let range = document.createRange();
    range.selectNodeContents($("email-preview"));
    let sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    try {
      if (document.execCommand("copy")) {
        sel.removeAllRanges();
        toast("E-mail formatado copiado. Cole no Outlook.");
        return;
      }
    } catch {}
    toast("Prévia selecionada. Pressione Ctrl+C e cole no Outlook.");
    return;
  }
  let el = document.createElement("textarea");
  el.value = text;
  document.body.appendChild(el);
  el.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {}
  el.remove();
  if (ok) toast("Copiado.");
  else {
    if (kind === "subject") {
      $("email-subject").select();
      toast("Assunto selecionado. Pressione Ctrl+C.");
    } else {
      let a = $("email-text");
      a.hidden = false;
      a.value = text;
      a.select();
      toast("Texto selecionado. Pressione Ctrl+C.");
    }
  }
}
async function refreshEmailStock(button) {
  if (!emailDraft || operationalSaving || dirty || failed) return;
  button.disabled = true;
  operationalSaving = true;
  const status = $("email-stock-status");
  status.textContent = "Consultando os saldos no servidor…";
  try {
    await reloadOperationalState();
    index();
    emailRefresh();
    status.textContent = "Saldos atualizados. Confira a prévia antes de enviar.";
  } catch {
    status.textContent = "Não foi possível consultar os saldos. A prévia mantém a última posição carregada.";
  } finally {
    operationalSaving = false;
    button.disabled = false;
  }
}
function emailDownload() {
  if (!emailDraft) return;
  download(
    '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>' +
      esc(emailSubject()) +
      "</title></head><body>" +
      emailBody() +
      "</body></html>",
    "HSB_Email_NS_" + emailDraft.date + ".html",
    "text/html;charset=utf-8",
  );
}
function emailCommit() {
  if (!emailDraft || emailDraft.saved) return;
  if (
    !confirm(
      "Aplicar este espelho ao estoque usando o fluxo de importação normal? Revise e confirme na próxima tela.",
    )
  )
    return;
  let p = structuredClone(emailDraft);
  navigate("import");
  let keys = new Set(activeReceipts().map(recKey)),
    dates = new Set(state.receipts.map((r) => receiptIdentity(r)));
  p.duplicates = p.recs.filter((r) => keys.has(recKey(r))).length;
  p.conflicts = p.recs.filter(
    (r) => !keys.has(recKey(r)) && dates.has(receiptIdentity(r)),
  ).length;
  pending = p;
  render();
}
function focusNSPreview() {
  $("ns-preview-title")?.scrollIntoView({ block: "start" });
  $("ns-preview-title")?.focus({ preventScroll: true });
}
function emailView() {
  const p = emailDraft;
  const documents = emailDocumentRows();
  const shortages = documents.filter((row) => emailOFR(row) === "Não atendido");
  const partials = documents.filter((row) => emailOFR(row) === "Parcialmente atendido");
  const affectedNotes = new Set([...shortages, ...partials].map(emailNF).filter(Boolean));
  const saved = savedConferences();
  const picker = saved.length > 1
    ? `<div class="actions ns-conference-actions"><label>Conferência gravada
        <select id="ns-conference-picker">${saved.map((report, index) =>
          `<option value="${index}" ${p?.saved && p.recs[0]?.loaded === report.recs[0]?.loaded && p.event === report.event ? "selected" : ""}>${br(report.date)} · ${esc(report.event)}</option>`).join("")}</select>
      </label><button type="button" class="btn" onclick="openConferenceNS(Number($('ns-conference-picker').value))">Abrir conferência escolhida</button></div>`
    : "";

  return (
    heading(
      "07 / Comunicação",
      "Preparar e-mail NS",
      "Prepare o relatório de faltas e parciais com a lista crítica para copiar ou baixar.",
      (saved.length ? '<button class="btn primary" onclick="openConferenceNS()">Usar última conferência</button>' : "") + picker + (p ? '<button type="button" class="btn" onclick="focusNSPreview()">Ir à prévia do NS</button>' : ""),
    ) +
    `<div class="drop hideprint" id="email-drop"><p>Arquivo .xlsx ou .xlsm com a aba Manobra.</p><input class="file" id="email-file" type="file" accept=".xlsx,.xlsm" onchange="emailLoad(this.files[0])"><button class="btn primary" onclick="$('email-file').click()">${emailBusy ? "Processando…" : "Carregar espelho para o NS"}</button>${emailError ? `<p class="redtext" role="alert">Falha: ${esc(emailError)}${p ? " · rascunho anterior preservado." : ""}</p>` : ""}</div><details class="panel"><summary>Opções da manobra</summary><label>Identificador da manobra no dia<input id="receipt-event" value="${esc(receiptEvent)}" oninput="receiptEvent=this.value" maxlength="40" aria-label="Identificador da manobra"></label><p>Use o mesmo identificador na revisão e outro para uma manobra independente.</p></details>` +
    (p ? attentionBanner(attentionMatches(p.recs)) : "") +
    (p
      ? `<div class="panel hideprint" style="margin-bottom:16px"><h2>${esc(p.file)} · ${br(p.date)}</h2><div class="grid">${kpi("Materiais", p.recs.length, "Códigos na manobra")}${kpi("Não atendidos", shortages.length, "Linhas por documento", "red")}${kpi("Parciais", partials.length, "Linhas por documento", "gold")}${kpi("Notas fiscais", affectedNotes.size, "Com falta total ou parcial")}</div>${p.recs.some(emailMismatch) ? '<div class="notice">Há divergências entre OFR e quantidades. Revise o espelho antes de enviar; a indicação de falta é preservada.</div>' : ""}<div class="actions"><label><input type="checkbox" ${emailPartial ? "checked" : ""} onchange="emailPartial=this.checked;emailRefresh(false)"> Incluir parcialmente atendidos</label><label><input type="checkbox" ${emailCounts ? "checked" : ""} onchange="emailCounts=this.checked;emailRefresh(false)"> Incluir reincidências do histórico</label>${p.saved ? (hasAccess("receipts.import") ? '<button class="btn" onclick="returnToConference()">Voltar à conferência</button>' : "") : '<button class="btn" onclick="emailCommit()">Aplicar espelho ao estoque</button>'}</div></div><div class="panel hideprint" style="margin-bottom:16px"><h2>Revisar listas críticas</h2><p>Seleção automática: saldo zero com meta = urgente; abaixo da meta = crítica 2. A previsão considera o espelho selecionado e preserva correções manuais. Você pode incluir, retirar ou mudar a prioridade de qualquer código neste e-mail, sem mudar o cadastro. ${state.settings.confirmed ? "" : "Consumo CD30 ainda não confirmado: revise as sugestões."} Reincidências contam dias/manobras registrados, não uma sequência presumida.</p><div class="toolbar" style="margin-top:12px"><input id="email-code" placeholder="Código de material"><select id="email-level"><option value="urgent">Urgente</option><option value="critical">Crítica 2</option></select><button class="btn primary" onclick="emailAdd()">Adicionar / classificar</button><button class="btn" onclick="emailReset()">Repor seleção automática</button></div><div class="toolbar"><input id="email-search" value="${esc(emailSearch)}" placeholder="Buscar código, P12 ou descrição" oninput="emailSearch=this.value;$('email-selection').innerHTML=emailSelectTable()"><select id="email-filter" onchange="emailOnly=this.value;$('email-selection').innerHTML=emailSelectTable()"><option value="selected" ${emailOnly === "selected" ? "selected" : ""}>Selecionados para o e-mail</option><option value="all" ${emailOnly === "all" ? "selected" : ""}>Todo o cadastro</option></select></div><div id="email-selection">${emailSelectTable()}</div></div><div class="panel"><div class="hideprint"><h2 id="ns-preview-title" tabindex="-1" style="scroll-margin-top:80px">Assunto e prévia do e-mail</h2><div class="toolbar"><textarea id="email-subject" aria-label="Assunto do e-mail" readonly rows="2" style="width:100%;max-width:650px;resize:vertical">${esc(emailSubject())}</textarea><button class="btn" onclick="emailCopy('subject')">Copiar assunto</button></div><div id="email-summary" class="muted"></div><p id="email-stock-status" role="status"></p><div class="actions" style="margin:12px 0"><button type="button" class="btn" onclick="refreshEmailStock(this)">Atualizar saldos</button><button class="btn primary" onclick="emailCopy('body')">Copiar e-mail formatado</button><button class="btn" onclick="emailCopy('plain')">Copiar texto</button><button class="btn" onclick="emailDownload()">Baixar HTML do e-mail</button><button class="btn" onclick="window.print()">Imprimir</button></div><textarea id="email-text" hidden rows="6" readonly></textarea><p>No Outlook, toque e segure no corpo da mensagem e escolha Colar. Se a cópia formatada estiver indisponível, use o texto ou baixe o HTML. Revise antes de enviar.</p></div><div id="email-preview" style="background:#fff;padding:16px;border:1px solid #dbe4eb;border-radius:6px;overflow:auto">${emailBody()}</div></div>`
      : '<div class="panel"><p>Selecione o espelho diário para gerar a tabela e as sugestões de lista crítica.</p></div>')
  );
}
function emailBind() {
  let d = $("email-drop");
  if (!d) return;
  d.ondragover = (e) => {
    e.preventDefault();
    d.classList.add("drag");
  };
  d.ondragleave = () => d.classList.remove("drag");
  d.ondrop = (e) => {
    e.preventDefault();
    d.classList.remove("drag");
    emailLoad(e.dataTransfer.files[0]);
  };
  if (emailDraft) emailRefresh(false);
}

let lastConfirmed = state;
let queued = Promise.resolve();
let failed = false;
let serial = 0;
const mutable = [
  "sCountDay",
  "fCountDay",
  "s",
  "sd",
  "st",
  "source",
  "f",
  "fd",
  "ft",
  "fsource",
  "manual",
  "monitor",
];
function deltaFrom(previous, next) {
  const items = [];
  const oldItems = new Map(previous.items.map((item) => [item.code, item]));
  for (const item of next.items) {
    const before = oldItems.get(item.code);
    const values = {};
    for (const key of mutable)
      if (before[key] !== item[key]) values[key] = item[key];
    if (Object.keys(values).length) items.push({ code: item.code, values });
  }
  return {
    items,
    ...(JSON.stringify(next.settings) !== JSON.stringify(previous.settings) ? { settings: next.settings } : {}),
    audit: next.audit.slice(previous.audit.length),
    receipts: next.receipts.slice(previous.receipts.length),
    batches: next.batches.slice(previous.batches.length),
  };
}
function save(attentionReviewed = []) {
  dirty = true;
  cacheRows = null;
  substitutesSource = null;
  if (failed) return Promise.resolve(false);
  const ticket = ++serial;
  const snapshot = structuredClone(state);
  $("save-status").textContent = "Salvando…";
  queued = queued.then(async () => {
    if (failed) return false;
    try {
      const change = { delta: deltaFrom(lastConfirmed, snapshot), attentionReviewed };
      const response = await hsbFetch("/api/state", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-HSB-Request": "1" },
        body: JSON.stringify({ revision, ...change }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw Error(
          data.message || (response.status === 409
            ? "Outro aparelho salvou uma alteração."
            : response.status === 403
              ? "Sua conta não tem permissão para esta alteração."
              : response.status === 401
                ? "Sua sessão expirou."
                : "O servidor não confirmou a gravação."),
        );
      }
      const committed = await response.json();
      revision = committed.revision;
      const newReceipts = change.delta?.receipts ?? [];
      if (newReceipts.length && committed.updatedAt) {
        const first = snapshot.receipts.length - newReceipts.length;
        for (let index = first; index < snapshot.receipts.length; index++) {
          const receipt = snapshot.receipts[index];
          const local = state.receipts[index];
          if (local && local.loaded === receipt.loaded && receiptIdentity(local) === receiptIdentity(receipt)) {
            local.loaded = committed.updatedAt;
          }
          receipt.loaded = committed.updatedAt;
        }
      }
      if (window.parent !== window)
        window.parent.postMessage(
          { type: "cyara:state-saved", updatedAt: committed.updatedAt },
          location.origin,
        );
      showLastChange(committed.updatedAt);
      lastConfirmed = snapshot;
      if (ticket === serial) {
        dirty = false;
        $("save-status").textContent = "Sincronizado";
      }
      return true;
    } catch (error) {
      failed = true;
      $("save-status").textContent = "Alteração pendente";
      $("sync-error").hidden = false;
      $("sync-message").textContent =
        error.message + " Guarde uma cópia das alterações antes de recarregar.";
      return false;
    }
  });
  return queued;
}
function showLastChange(timestamp) {
  const status = $("save-status");
  if (timestamp)
    status.dataset.updated = "Última alteração: " + time(timestamp);
  else delete status.dataset.updated;
}
async function init() {
  revision = window.hsbBoot.revision;
  lastConfirmed = structuredClone(state);
  index();
  render();
  $("save-status").textContent = "Sincronizado";
  showLastChange(window.hsbBoot.updatedAt);
  const params = new URLSearchParams(location.search);
  const requested = params.get("view");
  if (requested) navigate(requested, Object.fromEntries(params));
  if (globalConferenceMode) setInterval(refreshGlobalConference, 5000);
  if (requested === "email") {
    const report = params.get("report");
    if (report) {
      const found = savedConferences().findIndex((entry) => conferenceReportKey(entry) === report);
      if (found >= 0) openConferenceNS(found);
      else {
        emailError = "A manobra solicitada está indisponível. Escolha uma conferência gravada.";
        render();
      }
    } else if (params.get("latest") === "1" && latestConference()) openConferenceNS();
  }
  if (params.get("pdf") === "1") $("stock-pdf-file")?.closest("label")?.scrollIntoView({ block: "nearest" });
  if (params.get("embed") === "1" && window.parent !== window) {
    document.body.classList.add("mini-embedded");
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "/assets/mini-integration.css";
    if (!document.querySelector('link[href^="/assets/mini-integration.css"]')) document.head.append(link);
    let frame;
    const report = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() =>
        window.parent.postMessage(
          {
            type: "cyara:module-height",
            height: Math.ceil(
              document.querySelector(".main").getBoundingClientRect().height,
            ),
          },
          location.origin,
        ),
      );
    };
    new ResizeObserver(report).observe(document.querySelector(".main"));
    report();
  }
  async function refresh() {
    if (
      document.hidden ||
      dirty ||
      failed ||
      $("modal").classList.contains("open") ||
      ["email", "batch", "import", "conference", "resupply", "settings"].includes(current)
    )
      return;
    const currentSerial = serial;
    try {
      const check = await hsbFetch("/api/revision");
      if (check.status === 401) {
        location.replace("/");
        return;
      }
      if (!check.ok) return;
      if ((await check.json()).rev !== revision) {
        const response = await hsbFetch("/api/state");
        if (!response.ok) return;
        const fresh = await response.json();
        if (
          serial !== currentSerial ||
          dirty ||
          $("modal").classList.contains("open") ||
          ["email", "batch", "import", "conference", "resupply", "settings"].includes(current)
        )
          return;
        state = fresh;
        substituteReadAt = stamp();
        revision = Number(response.headers.get("X-HSB-Revision"));
        showLastChange(response.headers.get("X-HSB-Updated-At"));
        lastConfirmed = structuredClone(fresh);
        cacheRows = null;
        index();
        render();
      } else if (day() !== $("today").dataset.day) render();
    } catch {
      /* A failed read never replaces the last loaded inventory. */
    }
  }
  setInterval(refresh, 45000);
  document.addEventListener("visibilitychange", refresh);
  $("logout").onclick = async () => {
    if (dirty && !confirm("Ainda há alterações pendentes. Sair desta sessão?"))
      return;
    await hsbFetch("/logout", {
      method: "POST",
      headers: { "X-HSB-Request": "1" },
    });
    location.replace("/");
  };
}

function menu(open) {
  document.body.classList.toggle("menu-visible", open);
  $("open-menu").setAttribute("aria-expanded", String(open));
  if (open) $("close-menu").focus();
  else $("open-menu").focus();
}
$("open-menu").onclick = () => menu(true);
$("close-menu").onclick = $("scrim").onclick = () => menu(false);
document.querySelector("aside").addEventListener("click", (event) => {
  if (
    event.target.closest(".nav") &&
    document.body.classList.contains("menu-visible")
  )
    menu(false);
});
document.addEventListener("keydown", (event) => {
  if (!document.body.classList.contains("menu-visible")) return;
  if (event.key === "Escape") menu(false);
  if (event.key === "Tab") {
    const buttons = [...document.querySelectorAll("aside button")].filter(
      (b) => b.offsetWidth,
    );
    if (event.shiftKey && document.activeElement === buttons[0]) {
      event.preventDefault();
      buttons.at(-1).focus();
    }
    if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
      event.preventDefault();
      buttons[0].focus();
    }
  }
});
const smallScreen = matchMedia("(max-width:800px)");
function labelTables() {
  if (!smallScreen.matches) return;
  for (const table of document.querySelectorAll(
    ".tablewrap table:not([data-mobile])",
  )) {
    table.dataset.mobile = "1";
    const headers = [...table.querySelectorAll("th")].map((h) => h.textContent);
    for (const row of table.tBodies[0]?.rows || []) {
      row.setAttribute("role", "row");
      const cells = [...row.cells];
      cells.forEach((cell, i) => {
        cell.setAttribute("role", "cell");
        cell.dataset.label = headers[i] || "";
        if (/descrição|detalhes/i.test(headers[i]))
          cell.classList.add("wide-cell");
        const keyColumn = current === "critical" && ["Físico", "A solicitar"].includes(headers[i]);
        if (i >= 4 && !keyColumn) cell.classList.add("secondary-cell");
      });
      if (cells.length <= 6 || row.querySelector("select,input")) continue;
      row.classList.add("compact-row");
      const action = row.insertCell();
      action.className = "row-actions";
      const button = document.createElement("button");
      button.className = "mobile-expand";
      button.textContent = "Ver detalhes";
      button.setAttribute("aria-expanded", "false");
      button.onclick = () => {
        const open = row.classList.toggle("expanded");
        button.textContent = open ? "Recolher" : "Ver detalhes";
        button.setAttribute("aria-expanded", String(open));
      };
      action.append(button);
    }
  }
}
for (const id of ["content", "dialog"])
  new MutationObserver(labelTables).observe($(id), {
    childList: true,
    subtree: true,
  });
smallScreen.addEventListener("change", () => {
  if (!smallScreen.matches) document.body.classList.remove("menu-visible");
  labelTables();
});
labelTables();

async function loadBatchWorkbook(input) {
  const file = input.files[0],
    box = $("batchtext");
  if (!file) return;
  input.value = "";
  batchPending = null;
  $("batchpreview").textContent = "";
  try {
    if (file.size > 40e6) throw Error("O limite de arquivo é 40 MB.");
    const entry = await unzip(await file.arrayBuffer());
    const workbook = xml(await entry("xl/workbook.xml"));
    const sheet = nodes(workbook, "sheet").find(
      (s) => norm(s.getAttribute("name")) === "lancamentos",
    );
    if (!sheet)
      throw Error("A planilha precisa conter a aba Lançamentos do modelo.");
    const rel = nodes(
      xml(await entry("xl/_rels/workbook.xml.rels")),
      "Relationship",
    ).find((r) => r.getAttribute("Id") === sheet.getAttribute("r:id"));
    if (!rel) throw Error("A referência da aba é inválida.");
    const target = rel.getAttribute("Target");
    const rows = nodes(
      xml(
        await entry(target.startsWith("/") ? target.slice(1) : "xl/" + target),
      ),
      "row",
    );
    const saved = await entry("xl/sharedStrings.xml");
    const strings = saved
      ? nodes(xml(saved), "si").map((s) =>
          nodes(s, "t")
            .map((t) => t.textContent)
            .join(""),
        )
      : [];
    const result = [];
    for (const row of rows) {
      const values = ["", "", "", "", ""];
      for (const cell of nodes(row, "c")) {
        const col = cell.getAttribute("r")?.match(/^[A-Z]+/)?.[0];
        let value = first(cell, "v")?.textContent || "";
        const type = cell.getAttribute("t");
        if (type === "s") value = strings[Number(value)] ?? "";
        if (type === "inlineStr")
          value = nodes(cell, "t")
            .map((t) => t.textContent)
            .join("");
        if (
          type === "e" ||
          (first(cell, "f") && !value) ||
          /[\t\r\n]/.test(value)
        )
          throw Error(
            "Há uma célula inválida na linha " + row.getAttribute("r") + ".",
          );
        if (!/^[A-E]$/.test(col)) {
          if (value) throw Error("O modelo tem cinco colunas.");
          continue;
        }
        values[col.charCodeAt(0) - 65] = value;
      }
      if (values.some((v) => v !== "")) result.push(values);
    }
    if (
      result
        .shift()
        ?.map((v) => norm(v).trim())
        .join("|") !== "codigo|sistemico|fisico|consumo semanal|monitorar"
    )
      throw Error("Confira os cinco cabeçalhos do modelo.");
    if (box !== $("batchtext")) return;
    box.value = result.map((values) => values.join("\t")).join("\n");
    previewBatch();
  } catch (error) {
    if (box === $("batchtext")) $("batchpreview").textContent = error.message;
  }
}

document
  .querySelectorAll(".nav")
  .forEach((b) => b.addEventListener("click", () => navigate(b.dataset.view)));
$("modal").onclick = (e) => {
  if (e.target === $("modal")) closeModal();
};
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeModal();
});
init();
