import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
const fonts = join(dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")), "standard_fonts") + "/";
const qty = /^(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}$/;
export async function readStockPdf(bytes) {
  const task = getDocument({
    data: new Uint8Array(bytes), standardFontDataUrl: fonts,
    isEvalSupported: false, stopAtErrors: true,
  });
  try {
    const pdf = await task.promise;
    if (!pdf.numPages || pdf.numPages > 500) throw Error("PDF fora do limite de 500 páginas.");
    const balances = new Map();
    const descriptions = new Map();
    let date, reportedAt;
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const { items } = await page.getTextContent();
      const cells = items.filter((item) => item.str?.trim()).map((item) => ({
        text: item.str.trim(), line: item.transform[4], col: item.transform[5],
        end: item.transform[5] + item.width,
      }));
      const fail = (message) => { throw Error(`Página ${i}: ${message}`); };
      if (page.rotate !== 90 || !cells.some((x) => x.text === "Saldo" && x.col > 330 && x.col < 375))
        fail("formato do relatório Saldo de Estoque não reconhecido.");
      if (i === 1 && !cells.some((x) => /^(?:Almoxarifado\s*-\s*)?(?:SLO|HSB)$/i.test(x.text)))
        fail("unidade HSB/SLO não identificada.");
      const numbers = cells.filter((x) => x.text.startsWith("Página:"));
      if (!numbers.length || numbers.some((x) => x.text !== `Página: ${i}/${pdf.numPages}`))
        fail("numeração incompleta ou fora de ordem.");
      const stamp = cells.find((x) => x.text.startsWith("Impresso em:"))?.text.match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}:\d{2}:\d{2}))?/);
      if (!stamp) fail("data do relatório ausente.");
      const day = `${stamp[3]}-${stamp[2]}-${stamp[1]}`;
      if (date && day !== date) fail("data diferente das demais páginas.");
      date = day;
      if (i === 1 && stamp[4]) reportedAt = `${day}T${stamp[4]}-03:00`;
      const codes = cells.filter((x) => x.line >= 106 && x.line < 526 && Math.abs(x.end - 64) < 1 && /^\d{1,8}$/.test(x.text))
        .sort((a, b) => a.line - b.line);
      const descriptionsColumn = cells.filter((x) => Math.abs(x.col - 69) < 0.5);
      const amounts = cells.filter((x) => x.line >= 106 && x.line < 526 && Math.abs(x.end - 373) < 1 && qty.test(x.text));
      const available = cells.filter((x) => x.line >= 106 && x.line < 526 && Math.abs(x.end - 418) < 1 && qty.test(x.text));
      if (!codes.length || codes.length !== amounts.length || codes.length !== available.length) fail("quantidade de códigos e saldos não coincide.");
      for (const [index, code] of codes.entries()) {
        const matching = amounts.filter((value) => Math.abs(value.line - code.line) < 1);
        const availableCount = available.filter((value) => Math.abs(value.line - code.line) < 1).length;
        if (matching.length !== 1 || availableCount !== 1 || balances.has(code.text)) fail(`saldo ausente, ambíguo ou código repetido: ${code.text}.`);
        const amount = Number(matching[0].text.replaceAll(".", "").replace(",", "."));
        if (!Number.isFinite(amount) || amount > Number.MAX_SAFE_INTEGER) fail(`saldo inválido no código ${code.text}.`);
        balances.set(code.text, amount);
        const end = codes[index + 1]?.line ?? Math.min(code.line + 36, 526);
        const name = descriptionsColumn
          .filter((cell) => cell.line >= code.line - 1 && cell.line < end - 1)
          .sort((a, b) => a.line - b.line)
          .map((cell) => cell.text)
          .join(" ");
        const unit = cells.filter((cell) => Math.abs(cell.col - 427) < 0.5 && cell.line >= code.line - 1 && cell.line < end - 1)
          .sort((a, b) => a.line - b.line).map((cell) => cell.text).join(" ").replace(/-\s+/g, "-");
        if (name) descriptions.set(code.text, { name, unit });
      }
      page.cleanup();
    }
    return { date, reportedAt, pages: pdf.numPages, balances, descriptions };
  } finally {
    await task.destroy();
  }
}
