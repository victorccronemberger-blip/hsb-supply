import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { invoiceQuantity } from "./public/receipt-rules.js";
import { validCalendarDate } from "./validate.js";

const fonts = join(dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")), "standard_fonts") + "/";
const amountPattern = /^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,6})?$/;
const amount = (value) => amountPattern.test(value) ? Number(value.replaceAll(".", "").replace(",", ".")) : NaN;
const quantitiesMatch = (left, right) => Math.abs(left - right) < 2;
const keyText = (value) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function invoiceStamp(value) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}:\d{2}:\d{2})$/.exec(value ?? "");
  if (!match) return null;
  const day = `${match[3]}-${match[2]}-${match[1]}`;
  const stamp = `${day}T${match[4]}-03:00`;
  return validCalendarDate(day) && Number.isFinite(Date.parse(stamp)) ? stamp : null;
}

export async function readTransferNotePdf(bytes) {
  const task = getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: fonts, isEvalSupported: false, stopAtErrors: true });
  try {
    const pdf = await task.promise;
    if (!pdf.numPages || pdf.numPages > 100) throw Error("A nota deve ter de 1 a 100 páginas.");
    let reference, issuedAt, control, expectedLines;
    const entries = new Map();
    let lineCount = 0;
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const { items } = await page.getTextContent();
      const cells = items.filter((item) => item.str?.trim()).map((item) => ({ text: item.str.trim(), x: item.transform[4],
        y: item.transform[5], right: item.transform[4] + item.width }));
      const fail = (message) => { throw Error(`Página ${number}: ${message}`); };
      if (page.rotate !== 0 || !cells.some((cell) => keyText(cell.text) === "formulario para fins de transferencia de mercadorias"))
        fail("modelo CATE687 de transferência não reconhecido.");
      const pages = new Set(cells.map((cell) => /^Página:\s*(\d+\/\d+)$/.exec(cell.text)?.[1]).filter(Boolean));
      if (pages.size !== 1 || !pages.has(`${number}/${pdf.numPages}`)) fail("numeração incompleta ou fora de ordem.");
      const controls = new Set(cells.map((cell) => /^N[º°]\s*Controle\s*-\s*(\d+)$/.exec(cell.text)?.[1]).filter(Boolean));
      const pageControl = [...controls][0];
      if (controls.size !== 1 || (control && pageControl !== control)) fail("número de controle diferente das demais páginas.");
      control = pageControl;
      const notes = cells.filter((cell) => /^Nota Fiscal\s*-\s*\d+$/.test(cell.text));
      if (number === 1) {
        if (notes.length !== 1) fail("número da nota ausente ou ambíguo.");
        reference = notes[0].text.match(/\d+$/)[0];
        const issued = cells.find((cell) => cell.x > 275 && cell.x < 330 && Math.abs(cell.y - notes[0].y) < 3 && invoiceStamp(cell.text));
        issuedAt = invoiceStamp(issued?.text);
        if (!issuedAt) fail("data de emissão da NF ausente.");
      } else if (notes.some((cell) => !cell.text.endsWith(" " + reference))) {
        fail("há outra nota neste arquivo. Exporte um documento por nota fiscal.");
      }
      const totals = cells.filter((cell) => /^Total\(\d+\)$/.test(cell.text) && cell.x > 200 && cell.x < 270);
      if (number === pdf.numPages && totals.length === 1) expectedLines = Number(totals[0].text.match(/\d+/)[0]);
      if ((number < pdf.numPages && totals.length) || (number === pdf.numPages && !expectedLines)) fail("total de linhas ausente ou fora de posição.");
      const bottom = totals[0]?.y ?? 75;
      const top = notes.length ? notes[0].y - 18 : 775;
      const inTable = cells.filter((cell) => cell.y > bottom + 2 && cell.y < top);
      const codes = inTable.filter((cell) => cell.x >= 32 && cell.x <= 70 && /^\d{1,8}$/.test(cell.text)).sort((a, b) => b.y - a.y);
      const counts = inTable.filter((cell) => Math.abs((cell.x + cell.right) / 2 - 348.5) < 6 && amountPattern.test(cell.text));
      if (!codes.length || counts.length !== codes.length) fail("as linhas de material e a coluna Qtde não coincidem.");
      const usedQuantities = new Set();
      for (const [index, code] of codes.entries()) {
        const matching = counts.filter((cell) => quantitiesMatch(cell.y, code.y));
        const unit = inTable.filter((cell) => cell.x >= 290 && cell.x < 321 && Math.abs(cell.y - code.y) < 3);
        const next = codes[index + 1]?.y ?? bottom;
        const description = inTable.filter((cell) => cell.x >= 73 && cell.x < 230 && cell.y <= code.y + 2 && cell.y > next + 2)
          .sort((a, b) => b.y - a.y || a.x - b.x).map((cell) => cell.text).join(" ");
        const quantity = amount(matching[0]?.text);
        if (matching.length !== 1 || usedQuantities.has(matching[0]) || !invoiceQuantity(quantity) || unit.length !== 1 || !description)
          fail(`quantidade, unidade ou descrição inválida no código ${code.text}.`);
        usedQuantities.add(matching[0]);
        const row = entries.get(code.text) ?? { code: code.text, name: description, unit: unit[0].text, quantity: 0, lines: [] };
        if (keyText(row.unit) !== keyText(unit[0].text)) fail(`unidades diferentes no código repetido ${code.text}.`);
        row.quantity = Number((row.quantity + quantity).toFixed(6));
        if (!invoiceQuantity(row.quantity)) fail(`total inválido no código ${code.text}.`);
        row.lines.push({ page: number, ordinal: lineCount + 1, quantity });
        entries.set(code.text, row);
        lineCount++;
      }
      page.cleanup();
    }
    if (lineCount !== expectedLines) throw Error(`A nota declara ${expectedLines} linhas e foram lidas ${lineCount}. Confira o arquivo inteiro.`);
    return { reference, issuedAt, control, pages: pdf.numPages, lineCount, items: [...entries.values()], digest: createHash("sha256").update(bytes).digest("hex") };
  } finally {
    await task.destroy();
  }
}
