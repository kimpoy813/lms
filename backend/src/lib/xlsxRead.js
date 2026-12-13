// Reading the cells of an .xlsx an office filled in: the catalogue template, saved from Excel
// again with its data. Deliberately small: the sheets of one workbook, plain cells (shared,
// inline or formula results), numbers and dates, with the safety checks the gradebook template
// already needs (a zip that is what it claims to be, sizes bounded before anything is expanded).
import { strFromU8, unzipSync } from 'fflate';

const MAX_ENTRIES = 2_000;
const MAX_UNCOMPRESSED = 32 * 1024 * 1024;
const MAX_CELLS = 200_000;

export class WorkbookError extends Error {
  constructor(message) {
    super(message);
    this.name = 'WorkbookError';
  }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeXml = (text) =>
  String(text ?? '')
    .replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-z]+));/g, (whole, dec, hex, named) => {
      if (dec) return String.fromCodePoint(Number(dec));
      if (hex) return String.fromCodePoint(parseInt(hex, 16));
      return ENTITIES[named] ?? whole;
    });

const attr = (tag, name) => new RegExp(`\\b${name}=(?:"([^"]*)"|'([^']*)')`).exec(tag)?.slice(1).find((v) => v !== undefined);

/** Column letters → 0-based index ("A" 0, "AA" 26). */
export function columnIndex(letters) {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function parseSharedStrings(xml) {
  if (!xml) return [];
  const out = [];
  for (const si of xml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    // Rich text runs: <r><t>one</t></r><r><t>two</t></r>; a phonetic run (<rPh>) is not shown.
    const body = si[1].replace(/<rPh[\s\S]*?<\/rPh>/g, '');
    out.push([...body.matchAll(/<t(?: [^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1])).join(''));
  }
  return out;
}

/** Number formats that Excel applies to dates: 14–22 and 45–47 built in, or one written with y/m/d. */
function dateStyles(stylesXml) {
  if (!stylesXml) return new Set();
  const formats = new Map();
  for (const m of stylesXml.matchAll(/<numFmt [^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"[^>]*\/>/g)) {
    formats.set(Number(m[1]), decodeXml(m[2]));
  }
  const custom = [...stylesXml.matchAll(/<xf [^>]*numFmtId="(\d+)"/g)].map((m) => Number(m[1]));
  const dates = new Set();
  custom.forEach((id, index) => {
    const builtIn = id >= 14 && id <= 22;
    const builtInTime = id >= 45 && id <= 47;
    const code = formats.get(id) ?? '';
    if (builtIn || builtInTime || /[yd]/i.test(code)) dates.add(index);
  });
  return dates;
}

/** "2026-08-03" from what Excel stores for a date cell (days since 1899-12-30). */
function serialToDateKey(serial) {
  const ms = Math.round((Number(serial) - 25_569) * 86_400_000);
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

/**
 * @param {Buffer|Uint8Array} buffer
 * @returns {Map<string, { name: string, rows: string[][] }>} sheet name → its rows (raw cell text,
 *          empty trailing cells removed; an empty row is `[]`)
 */
export function readWorkbook(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? []);
  if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new WorkbookError('This file is not an Excel workbook.');
  let files;
  try {
    let total = 0;
    let entries = 0;
    files = unzipSync(new Uint8Array(bytes), {
      filter: (file) => {
        entries += 1;
        total += file.originalSize ?? 0;
        if (entries > MAX_ENTRIES || total > MAX_UNCOMPRESSED) throw new WorkbookError('This workbook is too large to read.');
        // The sheet parts, their workbook, the shared strings and styles, and the relationships
        // that say which part is which sheet.
        return /^(xl\/(workbook|sharedStrings|styles|_rels\/workbook\.xml\.rels)\.xml|xl\/worksheets\/[^/]+\.xml)$/.test(file.name);
      },
    });
  } catch (err) {
    if (err instanceof WorkbookError) throw err;
    throw new WorkbookError('This file is not a valid Excel workbook.');
  }
  const text = (name) => (files[name] ? strFromU8(files[name]) : null);
  const workbookXml = text('xl/workbook.xml');
  if (!workbookXml) throw new WorkbookError('This file is not a valid Excel workbook.');
  const shared = parseSharedStrings(text('xl/sharedStrings.xml'));
  const dates = dateStyles(text('xl/styles.xml'));
  // Sheet name → its part, by r:id → the relationship target.
  const rels = text('xl/_rels/workbook.xml.rels') ?? '';
  const targets = new Map();
  for (const m of rels.matchAll(/<Relationship [^>]*Id="([^"]+)"[^>]*Target="([^"]+)"[^>]*\/>|<Relationship [^>]*Target="([^"]+)"[^>]*Id="([^"]+)"[^>]*\/>/g)) {
    const id = m[1] ?? m[4];
    const target = (m[2] ?? m[3]).replace(/^\/?xl\//, '').replace(/^\//, '');
    targets.set(id, `xl/${target}`);
  }
  // Sheets without a relationship (a workbook written by a tool that omits them) are read in part
  // order, sheet1.xml first.
  const partsInOrder = Object.keys(files)
    .filter((name) => /^xl\/worksheets\/[^/]+\.xml$/.test(name))
    .sort((a, b) => (Number(/(\d+)\.xml$/.exec(a)?.[1] ?? 0)) - (Number(/(\d+)\.xml$/.exec(b)?.[1] ?? 0)));
  const sheets = new Map();
  let cells = 0;
  let sheetIndex = 0;
  for (const m of workbookXml.matchAll(/<sheet [^>]*\/>/g)) {
    const tag = m[0];
    const name = decodeXml(attr(tag, 'name') ?? '');
    const rid = attr(tag, 'r:id') ?? /r:id="([^"]+)"/.exec(tag)?.[1];
    const part = rid ? targets.get(rid) : null;
    const xml = part ? text(part) : text(partsInOrder[sheetIndex]) ?? null;
    sheetIndex += 1;
    const rows = [];
    if (xml) {
      for (const rowMatch of xml.matchAll(/<row [^>]*>([\s\S]*?)<\/row>|<row [^>]*\/>/g)) {
        const rowTag = /^<row [^>]*/.exec(rowMatch[0])?.[0] ?? '';
        const r = Number(attr(rowTag, 'r') ?? rows.length + 1) - 1;
        while (rows.length < r) rows.push([]);
        const cellsInRow = [];
        for (const cell of rowMatch[0].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
          cells += 1;
          if (cells > MAX_CELLS) throw new WorkbookError('This workbook has too many cells to read.');
          const attrs = cell[1];
          const body = cell[2] ?? '';
          const ref = attr(attrs, 'r') ?? '';
          const col = /^[A-Z]+/.exec(ref) ? columnIndex(/^[A-Z]+/.exec(ref)[0]) : cellsInRow.length;
          const style = Number(attr(attrs, 's') ?? -1);
          const type = attr(attrs, 't') ?? 'n';
          let value = '';
          if (type === 'inlineStr') value = [...body.matchAll(/<t(?: [^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => decodeXml(t[1])).join('');
          else {
            const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
            if (v !== undefined) {
              if (type === 's') value = shared[Number(v)] ?? '';
              else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
              else if (type === 'str' || type === 'e') value = decodeXml(v);
              else value = dates.has(style) ? (serialToDateKey(v) ?? v) : decodeXml(v);
            }
          }
          while (cellsInRow.length < col) cellsInRow.push('');
          cellsInRow[col] = String(value ?? '').trim();
        }
        while (cellsInRow.length > 0 && cellsInRow[cellsInRow.length - 1] === '') cellsInRow.pop();
        rows[r] = cellsInRow;
      }
    }
    while (rows.length > 0 && (rows[rows.length - 1] ?? []).length === 0) rows.pop();
    sheets.set(name, { name, rows: rows.map((row) => row ?? []) });
  }
  return sheets;
}

/** CSV text as one sheet (Excel's "Save as CSV" keeps only the active sheet; we tell the user). */
export function csvToRows(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const input = String(text ?? '').replace(/^\ufeff/, '');
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c !== ''));
}
