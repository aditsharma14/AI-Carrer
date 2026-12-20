// A small RFC 4180 CSV reader: quoted fields, doubled quotes, commas and newlines inside quotes, CRLF or LF, an optional BOM.
// No dependency; the input is a string. Returns { header, rows } where rows are objects keyed by header name, with a 1-based `line`
// (of the record's first physical line) so a validation report can point at the exact place.
/**
 * @param {any} text
 */
function parseCsv(text, { maxRows = 100_000 } = {}) {
  const src = String(text).replace(/^\uFEFF/, '');
  /**
   * @type {{ cells: any[]; }[]}
   */
  /** @type {{ line: number, cells: any[] }[]} */
  const records = [];
  let field = '';
  /**
   * @type {string[]}
   */
  let record = [];
  let inQuotes = false;
  let line = 1;
  let startLine = 1;
  const endField = () => { record.push(field); field = ''; };
  const endRecord = () => { endField(); if (!(record.length === 1 && record[0] === '')) records.push({ line: startLine, cells: record }); record = []; startLine = line + 1; };
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i += 1; } else if (c === '"') inQuotes = false;
      else { if (c === '\n') line += 1; field += c; }
    } else if (c === '"' && field === '') inQuotes = true;
    else if (c === ',') endField();
    else if (c === '\n') { endRecord(); line += 1; startLine = line; } else if (c !== '\r') field += c;
    if (records.length > maxRows) throw new Error(`CSV has more than ${maxRows} rows`);
  }
  if (inQuotes) throw new Error('CSV ends inside a quoted field');
  if (field !== '' || record.length) endRecord();
  if (!records.length) return { header: [], rows: [] };
  const header = records[0].cells.map((/** @type {string} */ h) => h.trim());
  /**
   * @param {{ line: any, cells: any }} param0
   */
  const rows = records.slice(1).map(({ line: ln, cells }) => ({ line: ln, values: Object.fromEntries(header.map((/** @type {any} */ h, /** @type {number} */ i) => [h, cells[i] ?? ''])), extraCells: Math.max(0, cells.length - header.length) }));
  return { header, rows };
}

module.exports = { parseCsv };
