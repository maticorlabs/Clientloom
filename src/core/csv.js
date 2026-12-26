import { invalid } from './errors.js';

const DELIMITERS = [',', ';', '\t'];

function detectDelimiter(text) {
  const counts = new Map(DELIMITERS.map((d) => [d, 0]));
  let quoted = false;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '\n' || c === '\r')) {
      if ([...counts.values()].some(Boolean)) break;
    } else if (!quoted && counts.has(c)) counts.set(c, counts.get(c) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

/** Reads CSV text. Returns [{line, cells}] where line is the number in the file. */
export function parseCsv(input, { maxRows = 20_000 } = {}) {
  const text = String(input).replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(text);
  const rows = [];
  let cells = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let startLine = 1;
  const endRow = () => {
    cells.push(cell);
    cell = '';
    if (cells.some((c) => c.trim() !== '')) rows.push({ line: startLine, cells });
    if (rows.length > maxRows) throw invalid(`The file has more than ${maxRows.toLocaleString('en-US')} lines. Please divide it.`);
    cells = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (c === '"') quoted = false;
      else { if (c === '\n') line += 1; cell += c; }
    } else if (c === '"' && cell.trim() === '') { quoted = true; cell = ''; }
    else if (c === delimiter) { cells.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      endRow();
      line += 1;
      startLine = line;
    } else cell += c;
  }
  if (quoted) throw invalid(`A quotation mark that starts in line ${startLine} is never closed.`);
  if (cell !== '' || cells.length) endRow();
  return rows;
}

/** A cell that a spreadsheet would run as a formula gets an apostrophe in front. */
export function neutralise(value) {
  const text = String(value ?? '');
  return /^[\s\u00A0]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/.test(text) || /^[\t\r\n]/.test(text) ? `'${text}` : text;
}

export function stringifyCsv(header, rows) {
  const encode = (value) => {
    const text = neutralise(value);
    return /[",;\t\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return `\uFEFF${[header, ...rows].map((row) => row.map(encode).join(',')).join('\r\n')}\r\n`;
}
