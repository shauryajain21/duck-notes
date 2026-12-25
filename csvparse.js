// One CSV reader for the app (bundled into src/csv.js) and the server (files.js, mcp.js).
// Handles quotes, line breaks inside quotes, Windows line ends, a byte-order mark, and , ; or tab separators.
function sniff(text) {
  const count = { ',': 0, ';': 0, '\t': 0 };
  let q = false;
  for (let i = 0; i < text.length && i < 20000; i++) {
    const c = text[i];
    if (c === '"') q = !q;
    else if (!q && c === '\n' && i > 0) break;
    else if (!q && c in count) count[c]++;
  }
  const best = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
  return best[1] ? best[0] : ',';
}
function parseCsv(input) {
  const text = String(input || '').replace(/^\uFEFF/, '');
  const sep = sniff(text), rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"' && cell === '') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = ''; rows.push(row); row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const full = rows.filter(r => r.some(v => v.trim() !== ''));
  const width = full.reduce((w, r) => Math.max(w, r.length), 0);
  const head = full.length ? Array.from({ length: width }, (_, i) => (full[0][i] || '').trim() || `Column ${i + 1}`) : [];
  return { head, rows: full.slice(1).map(r => (r.length < width ? r.concat(Array(width - r.length).fill('')) : r)) };
}
// "$1,234.50", "(12)", "45%" -> a number; anything else -> null.
function toNumber(v) {
  const s = String(v).trim();
  if (!/^\(?[-+]?[$€£₹]?\s?[-+]?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?%?\)?$/.test(s) || !/\d/.test(s)) return null;
  const n = Number(s.replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? (/^\(.*\)$/.test(s) ? -n : n) : null;
}
const csvCell = v => (/[",\n\r]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
module.exports = { parseCsv, toNumber, csvCell };
