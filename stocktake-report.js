import { escapeMarkup, makeXlsx } from "./public/xlsx.js";

const headers = ["Código", "Descrição", "Físico contado", "Diferença", "Situação", "Saldo", "Data/Hora do saldo"];
const numberFormat = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 6 });
const datetime = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const codeOrder = new Intl.Collator("pt-BR", { numeric: true });

function balanceDate(timestamp, day) {
  const date = timestamp && new Date(timestamp);
  if (date && Number.isFinite(date.valueOf())) {
    const { year, month, day, hour, minute, second } = Object.fromEntries(datetime.formatToParts(date).map(({ type, value }) => [type, value]));
    return { excelDate: Date.UTC(+year, +month - 1, +day, +hour, +minute, +second) / 86400000 + 25569,
      label: `${day}/${month}/${year} ${hour}:${minute}:${second}` };
  }
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const milliseconds = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(milliseconds) ? { excelDate: milliseconds / 86400000 + 25569,
    dateOnly: true, label: day.split("-").reverse().join("/") } : null;
}

export function stocktakeReportRows(entries, items) {
  const balances = new Map(items.map((item) => [item.code, item]));
  return entries.map(({ code, name, qty }) => {
    const item = balances.get(code);
    const balance = Number.isFinite(item?.s) ? item.s : null;
    const delta = balance === null ? null : Number((qty - balance).toFixed(6));
    const status = delta === null ? "Sem saldo" : delta < 0 ? "Falta" : delta > 0 ? "Sobra" : "Conferido";
    return [code, name, qty, delta, status, balance, balance === null ? null : balanceDate(item.st, item.sd)];
  }).sort(([a], [b]) => codeOrder.compare(a, b));
}

export function stocktakeReportXlsx(rows) {
  return makeXlsx([{
    name: "Inventário", headers, rows, widths: [13, 55, 18, 15, 17, 15, 26],
    freezeCode: true, statusColumn: 4,
    rowHeight: (row) => 16 * Math.max(1, Math.ceil(row[1].length / 50)) + 4,
  }]);
}

export function stocktakeReportPrint(rows, { closed, pendingPhotos, generatedAt }) {
  const cell = (value) => value == null ? "—" : escapeMarkup(typeof value === "number" ? numberFormat.format(value) : value.label ?? value);
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Cyara · Planilha de inventário</title>
<style>
  :root { font-family: Arial, sans-serif; color: #183349; background: #eef3f7; }
  body { margin: 0; padding: 18px; }
  main { max-width: 1080px; margin: auto; background: #fff; padding: clamp(14px, 3vw, 32px); border-radius: 12px; }
  header { display: flex; justify-content: space-between; flex-wrap: wrap; align-items: start; gap: 12px; margin-bottom: 16px; }
  h1 { font-size: 22px; margin: 0 0 7px; }
  p { font-size: 13px; margin: 4px 0; line-height: 1.35; }
  button { min-height: 44px; border: 1px solid #22465e; border-radius: 8px; padding: 8px 14px; color: #fff; background: #22465e; font: inherit; }
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 8px 7px; border-bottom: 1px solid #cad6df; text-align: left; vertical-align: top; }
  th { background: #e7eef4; white-space: normal; }
  td:nth-child(2) { width: 38%; min-width: 160px; overflow-wrap: anywhere; }
  td:not(:nth-child(2)) { white-space: nowrap; }
  :is(td,th):is(:nth-child(3),:nth-child(4),:nth-child(6)) { text-align: right; }
  @page { size: A4 landscape; margin: 10mm; }
  @media print {
    :root { color: #111; background: #fff; }
    body, main { margin: 0; padding: 0; }
    button { display: none; }
    .table-wrap { overflow: visible; }
    th, td { padding: 5px; border-color: #888; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
    table { font-size: 10pt; }
  }
</style></head><body><main><header><div>
<h1>Cyara · Planilha de inventário</h1>
<p>Contagem finalizada em ${escapeMarkup(datetime.format(new Date(closed)))} · ${rows.length} itens</p>
<p>Saldo sistêmico consultado em ${escapeMarkup(datetime.format(generatedAt))} (Brasília). Diferença = físico contado − saldo.</p>
${pendingPhotos ? `<p>${pendingPhotos} contagem(ns) com foto aguardam identificação.</p>` : ""}
</div><button type="button" onclick="window.print()">Imprimir ou salvar PDF</button></header>
<div class="table-wrap"><table><thead><tr>${headers.map((text) => `<th scope="col">${text}</th>`).join("")}</tr></thead>
<tbody>${rows.map((row) => `<tr>${row.map((value) => `<td>${cell(value)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
</main><script>window.addEventListener('load', () => window.print(), {once:true});</script></body></html>`;
}
