// Minimal, dependency-free .xlsx (OOXML SpreadsheetML) writer — just enough for our exports:
// one or more sheets, each a grid of rows (header row included) holding strings and numbers.
// Strings are written INLINE (t="inlineStr"), so there's no shared-strings table to manage.
// The archive uses STORE (compression method 0), which every xlsx reader accepts, so we need
// only a CRC-32 and the plain ZIP headers — no deflate dependency. Pure: buildXlsx returns a
// Uint8Array (the browser wraps it in a Blob). Unit-tested in xlsx.test.js.

const enc = new TextEncoder();

// --- CRC-32 (IEEE), table built once ---
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; }
  return t;
})();
function crc32(bytes){
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

const xmlEsc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// 0-based column index → letter(s): 0→A, 25→Z, 26→AA …
export function colLetter(i){ let s = ''; i += 1; while (i > 0){ const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }

// --- cell styles ---------------------------------------------------------
// A cell may be a primitive (string|number|null) or { v, s } where `s` names a style below.
// The names map to the cellXfs indices in STYLES_XML (keep the two in step).
const STYLE = { default: 0, header: 1, title: 2, section: 3, total: 4, muted: 5, money: 6, moneyTotal: 7, subhead: 8, meta: 9 };
const styleIdx = (name) => STYLE[name] || 0;
const cellVal = (cell) => (cell && typeof cell === 'object' && !Array.isArray(cell)) ? cell.v : cell;
const cellStyle = (cell) => (cell && typeof cell === 'object' && !Array.isArray(cell)) ? cell.s : null;

// The styles part: one money number format (#,##0), a few fonts/fills/borders, and the cellXfs
// that STYLE indexes into. Mild, light palette (soft blue headers, faint section/total tints).
const STYLES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0"/></numFmts>' +
  '<fonts count="5">' +
    '<font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/></font>' +
    '<font><b/><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/></font>' +
    '<font><b/><sz val="15"/><color rgb="FF1F3864"/><name val="Calibri"/><family val="2"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FF1F3864"/><name val="Calibri"/><family val="2"/></font>' +
    '<font><i/><sz val="10"/><color rgb="FF7F7F7F"/><name val="Calibri"/><family val="2"/></font>' +
  '</fonts>' +
  '<fills count="5">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFDCE6F1"/><bgColor indexed="64"/></patternFill></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFF2F4F8"/><bgColor indexed="64"/></patternFill></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFEAF1FB"/><bgColor indexed="64"/></patternFill></fill>' +
  '</fills>' +
  '<borders count="3">' +
    '<border><left/><right/><top/><bottom/><diagonal/></border>' +
    '<border><left/><right/><top/><bottom style="thin"><color rgb="FFB4C6E7"/></bottom><diagonal/></border>' +
    '<border><left/><right/><top style="thin"><color rgb="FFB4C6E7"/></top><bottom/><diagonal/></border>' +
  '</borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="10">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +                                                                                 // 0 default
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>' +                                      // 1 header
    '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +                                                                    // 2 title
    '<xf numFmtId="0" fontId="3" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +                                                      // 3 section
    '<xf numFmtId="0" fontId="1" fillId="4" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>' +                                      // 4 total
    '<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>' +     // 5 muted
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +                                                          // 6 money
    '<xf numFmtId="164" fontId="1" fillId="4" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>' +              // 7 moneyTotal
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +                                                                    // 8 subhead
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +                                                                    // 9 meta (bold label)
  '</cellXfs>' +
  '</styleSheet>';

// one <c> cell at ref (e.g. "B3"): numbers as a numeric <v>, anything else as an inline string
// (blank → an empty self-closing cell). xml:space="preserve" keeps leading/trailing spaces.
// `forceStyle` (a style name) applies when the cell has no explicit style — used for header rows.
function cellXml(ref, cell, forceStyle){
  const v = cellVal(cell);
  const name = cellStyle(cell) || forceStyle || null;
  const si = name ? styleIdx(name) : 0;
  const sAttr = si ? ' s="' + si + '"' : '';
  if (isNum(v)) return '<c r="' + ref + '"' + sAttr + '><v>' + v + '</v></c>';
  const s = (v == null) ? '' : String(v);
  if (s === '') return '<c r="' + ref + '"' + sAttr + '/>';
  return '<c r="' + ref + '"' + sAttr + ' t="inlineStr"><is><t xml:space="preserve">' + xmlEsc(s) + '</t></is></c>';
}

// Estimate column widths from content (each cell clamped so one long note can't blow out a column).
function colsXml(rows){
  const w = [];
  (rows || []).forEach((row) => (row || []).forEach((cell, c) => {
    const v = cellVal(cell); const len = Math.min((v == null ? '' : String(v)).length, 50);
    if (len > (w[c] || 0)) w[c] = len;
  }));
  if (!w.length) return '';
  const cols = w.map((len, c) => '<col min="' + (c + 1) + '" max="' + (c + 1) + '" width="' + Math.min(Math.max(len + 2, 9), 48) + '" customWidth="1"/>').join('');
  return '<cols>' + cols + '</cols>';
}

// opts.header (default true): style the first row as a column header. Pass header:false for sheets
// whose first row is not a column header (e.g. the summary, which styles its own cells).
export function sheetXml(rows, opts){
  opts = opts || {};
  const header = opts.header !== false;
  const body = (rows || []).map((row, r) => {
    const force = (header && r === 0) ? 'header' : null;
    return '<row r="' + (r + 1) + '">' + row.map((v, c) => cellXml(colLetter(c) + (r + 1), v, force)).join('') + '</row>';
  }).join('');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    colsXml(rows) + '<sheetData>' + body + '</sheetData></worksheet>';
}

// sheet names: strip the characters Excel forbids, trim to 31 chars, never empty.
function safeName(n, i){
  const s = String(n == null ? '' : n).replace(/[\\/?*\[\]:]/g, ' ').slice(0, 31).trim();
  return s || ('Sheet' + (i + 1));
}

// sheets: [{ name, rows: (string|number|null)[][] }] — rows INCLUDES the header row.
export function buildXlsx(sheets){
  sheets = sheets || [];
  const names = sheets.map((s, i) => safeName(s.name, i));
  const files = [];
  files.push(['[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    sheets.map((s, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') +
    '</Types>']);
  files.push(['_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>']);
  files.push(['xl/workbook.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets>' + names.map((n, i) => '<sheet name="' + xmlEsc(n) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets></workbook>']);
  files.push(['xl/_rels/workbook.xml.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheets.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') +
    '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>']);
  files.push(['xl/styles.xml', STYLES_XML]);
  sheets.forEach((s, i) => files.push(['xl/worksheets/sheet' + (i + 1) + '.xml', sheetXml(s.rows || [], { header: s.header !== false })]));
  return zipStore(files);
}

// --- plain ZIP container, STORE method (no compression) ---
function zipStore(files){
  const u16 = (n) => [n & 0xFF, (n >>> 8) & 0xFF];
  const u32 = (n) => [n & 0xFF, (n >>> 8) & 0xFF, (n >>> 16) & 0xFF, (n >>> 24) & 0xFF];
  const parts = [], central = [];
  let offset = 0;
  for (const [name, content] of files){
    const nameBytes = enc.encode(name);
    const data = enc.encode(content);
    const crc = crc32(data), size = data.length;
    const lfh = [].concat(u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0),
      u32(crc), u32(size), u32(size), u16(nameBytes.length), u16(0));
    parts.push(new Uint8Array(lfh), nameBytes, data);
    central.push({ nameBytes, crc, size, offset });
    offset += lfh.length + nameBytes.length + size;
  }
  const cdStart = offset;
  const cdParts = [];
  for (const c of central){
    const cd = [].concat(u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0),
      u32(c.crc), u32(c.size), u32(c.size), u16(c.nameBytes.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(c.offset));
    cdParts.push(new Uint8Array(cd), c.nameBytes);
    offset += cd.length + c.nameBytes.length;
  }
  const cdSize = offset - cdStart;
  const eocd = [].concat(u32(0x06054b50), u16(0), u16(0), u16(central.length), u16(central.length), u32(cdSize), u32(cdStart), u16(0));
  const all = [...parts, ...cdParts, new Uint8Array(eocd)];
  let total = 0; for (const a of all) total += a.length;
  const out = new Uint8Array(total);
  let p = 0; for (const a of all){ out.set(a, p); p += a.length; }
  return out;
}
