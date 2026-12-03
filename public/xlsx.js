export const escapeMarkup = (value) => String(value ?? "").replace(/[&<>"']/g, (char) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const enc = new TextEncoder();
// Standard XLSX export (uncompressed ZIP, typed cells, filters, frozen header, print titles).
const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
export function crc32(b) {
  let c = 0xffffffff;
  for (let n of b) c = crcTable[(c ^ n) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
export function zipStore(files, type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") {
  let parts = [],
    central = [],
    offset = 0;
  for (let [name, entry] of files instanceof Map ? files : Object.entries(files)) {
    let n = enc.encode(name),
      data = typeof entry === "string" ? enc.encode(entry) : entry.data,
      crc = typeof entry === "string" ? crc32(data) : entry.crc,
      method = typeof entry === "string" ? 0 : entry.method,
      raw = typeof entry === "string" ? data.length : entry.raw,
      h = new Uint8Array(30 + n.length),
      v = new DataView(h.buffer);
    v.setUint32(0, 0x04034b50, true);
    v.setUint16(4, 20, true);
    v.setUint16(6, 0x800, true);
    v.setUint16(8, method, true);
    v.setUint32(14, crc, true);
    v.setUint32(18, data.length, true);
    v.setUint32(22, raw, true);
    v.setUint16(26, n.length, true);
    h.set(n, 30);
    parts.push(h, data);
    let c = new Uint8Array(46 + n.length),
      cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x800, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, raw, true);
    cv.setUint16(28, n.length, true);
    cv.setUint32(42, offset, true);
    c.set(n, 46);
    central.push(c);
    offset += h.length + data.length;
  }
  let end = new Uint8Array(22),
    ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(
    12,
    central.reduce((a, b) => a + b.length, 0),
    true,
  );
  ev.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type });
}
const xesc = (s) =>
    escapeMarkup(
      String(s ?? "")
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
        .slice(0, 32767),
    ),
  col = (n) => {
    let s = "";
    for (; n > 0; n = Math.floor((n - 1) / 26))
      s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
  },
  prefix = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  mainNS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  relNS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export function makeXlsx(sheets) {
  let files = {};
  files["[Content_Types].xml"] =
    prefix +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`;
  files["_rels/.rels"] =
    prefix +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relNS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  files["xl/workbook.xml"] =
    prefix +
    `<workbook xmlns="${mainNS}" xmlns:r="${relNS}"><bookViews><workbookView/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${xesc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><definedNames>${sheets.map((s, i) => `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${xesc(s.name)}'!$1:$1</definedName>`).join("")}</definedNames></workbook>`;
  files["xl/_rels/workbook.xml.rels"] =
    prefix +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="${relNS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${relNS}/styles" Target="styles.xml"/></Relationships>`;
  const xlsxDateFormats = '<numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy hh:mm:ss"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/></numFmts>';
  const dateStyles = '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>';
  files["xl/styles.xml"] =
    prefix +
    `<styleSheet xmlns="${mainNS}">${xlsxDateFormats}<fonts count="2"><font><sz val="11"/><name val="Calibri"/><color rgb="FF193347"/></font><font><b/><sz val="11"/><name val="Calibri"/><color rgb="FFFFFFFF"/></font></fonts><fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF123A52"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF1D1"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE4EFFD"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE6F3EE"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="4" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="5" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>${dateStyles}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  sheets.forEach((s, i) => {
    let rows = [s.headers, ...s.rows],
      last = col(s.headers.length),
      range = `A1:${last}${rows.length}`;
    let content = rows
      .map(
        (r, j) => {
          const height = j === 0 ? 32 : s.rowHeight?.(r) ?? (r.some((v) => typeof v === "string" && v.includes("\n")) ? 66 : null);
          return `<row r="${j + 1}"${height ? ` ht="${height}" customHeight="1"` : ""}>${r
            .map((v, k) => {
              if (v === null || v === undefined) return "";
              let ref = col(k + 1) + (j + 1),
                statusStyle = k === s.statusColumn ? { Falta: 3, Sobra: 4, Conferido: 5 }[v] : null,
                sty = j === 0 ? 1 : statusStyle ?? (typeof v === "string" ? 2 : 0);
              if (Number.isFinite(v.excelDate)) return `<c r="${ref}" s="${v.dateOnly ? 7 : 6}"><v>${v.excelDate}</v></c>`;
              return Number.isFinite(v)
                ? `<c r="${ref}" s="${sty}"><v>${v}</v></c>`
                : `<c r="${ref}" t="inlineStr" s="${sty}"><is><t xml:space="preserve">${xesc(v)}</t></is></c>`;
            })
            .join("")}</row>`;
        },
      )
      .join("");
    let widths =
      s.widths ||
      s.headers.map((h) =>
        h.includes("Descrição")
          ? 52
          : h.includes("Substituto") || h.includes("Mapeamento")
            ? 36
            : h.includes("Detalhes")
              ? 70
              : h.includes("Data") || h.includes("Timestamp")
                ? 21
                : Math.max(13, Math.min(25, h.length + 3)),
      );
    files[`xl/worksheets/sheet${i + 1}.xml`] =
      prefix +
      `<worksheet xmlns="${mainNS}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="${range}"/><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ${s.freezeCode ? 'xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight"' : 'ySplit="1" topLeftCell="A2" activePane="bottomLeft"'} state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="21"/><cols>${widths.map((w, k) => `<col min="${k + 1}" max="${k + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${content}</sheetData><autoFilter ref="${range}"/><pageMargins left="0.25" right="0.25" top="0.4" bottom="0.4" header="0.15" footer="0.15"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
  });
  return zipStore(files);
}
