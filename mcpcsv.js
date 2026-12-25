// The agent tools for CSV files in notes (the "Data dump"): list_csvs, read_csv, add_csv, edit_csv.
// A file never changes in place. An edit saves a new file and points the page at it, so the page's history still
// opens the old one, and a file's id doubles as its version: an edit made from a stale id is refused.
const { z } = require('zod');
const { parseCsv, csvCell } = require('./csvparse');
const { cleanName, saveFile, MAX_BYTES } = require('./files');

const DATA_DUMP = 'Data dump';
const RE = /<div data-type="csv" data-id="([^"]*)" data-name="([^"]*)"><\/div>/g;
const unesc = s => s.replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const block = (id, name) => `<div data-type="csv" data-id="${id}" data-name="${name.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></div>`;
const toCsv = t => [t.head, ...t.rows].map(r => r.map(v => csvCell(String(v))).join(',')).join('\n') + '\n';
const many = (n, w) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;
const shape = t => `${many(t.rows.length, 'row')}, ${many(t.head.length, 'column')}`;

function register(server, { pool, wrap, mutate, load, findNote, findPlace, pathOf, uid, agent, UserError, readOnly, writes }) {
  const all = nodes => Object.values(nodes).filter(n => n.type === 'note')
    .flatMap(n => [...String(n.body || '').matchAll(RE)].map(m => ({ id: m[1], name: unesc(m[2]), note: n })));
  const label = l => l.map(f => `"${f.name}" (id ${f.id}, in "${f.note.name}")`).join('; ');
  function find(nodes, ref) {
    const files = all(nodes), r = ref.trim(), low = r.toLowerCase();
    let hits = files.filter(f => f.id === r);
    if (!hits.length) hits = files.filter(f => f.name.toLowerCase() === low || f.name.toLowerCase().replace(/\.(csv|tsv)$/, '') === low);
    if (!hits.length) {
      let n = null; try { n = findNote(nodes, r); } catch (e) {}
      hits = n ? files.filter(f => f.note.id === n.id) : [];
    }
    if (!hits.length) throw new UserError(files.length ? `No CSV file matches "${r}" (a file's id changes whenever it is edited). Files: ${label(files.slice(0, 30))}.` : 'There are no CSV files in the notes yet. Add one with add_csv.');
    if (new Set(hits.map(f => f.id)).size > 1) throw new UserError(`Several files match "${r}": ${label(hits)}. Use the id.`);
    return hits[0];
  }
  async function open(id) {
    const row = (await pool.query('select data from files where id = $1', [id])).rows[0];
    if (!row) throw new UserError('That file is gone from the server.');
    return parseCsv(row.data.toString('utf8'));
  }
  function parseGiven(csv) {
    const t = parseCsv(String(csv).replace(/\0/g, ''));
    if (!t.head.length) throw new UserError('That CSV is empty. The first line must be the column names.');
    return t;
  }
  async function store(name, t) {
    const text = toCsv(t);
    if (Buffer.byteLength(text) > MAX_BYTES) throw new UserError('That would make the file over 15 MB. Split it into several files.');
    return saveFile(pool, name, Buffer.from(text));
  }

  server.registerTool('list_csvs', {
    title: 'List CSV files',
    description: 'Every CSV file in the user\'s notes (most are in the "Data dump" section): name, id, the page it is on, size and columns.',
    annotations: readOnly,
  }, wrap(async () => {
    const nodes = await load(pool), files = all(nodes);
    if (!files.length) return 'No CSV files yet. Add one with add_csv.';
    const info = new Map((await pool.query('select id, octet_length(data) as size, substring(data from 1 for 4000) as top from files where id = any($1)', [files.map(f => f.id)])).rows.map(r => [r.id, r]));
    return files.map(f => {
      const r = info.get(f.id);
      return `- ${f.name} (id ${f.id}) · on "${f.note.name}" (note id ${f.note.id}, in ${pathOf(nodes, f.note)}) · `
        + (r ? `${r.size < 10240 ? (r.size / 1024).toFixed(1) : Math.round(r.size / 1024)} KB · columns: ${parseCsv(r.top.toString('utf8')).head.slice(0, 30).join(', ')}` : 'file missing');
    }).join('\n');
  }));

  server.registerTool('read_csv', {
    title: 'Read a CSV file',
    description: 'Read rows of a CSV file in the notes: the columns, how many rows there are, and up to 200 rows at a time as CSV. '
      + 'The first column, "#", is the row number (for edit_csv); it is not part of the file. Filter with words a row must contain, or page with offset.',
    inputSchema: {
      csv: z.string().min(1).describe('The file\'s id or name, or the page it is on'),
      query: z.string().optional().describe('Only rows containing all these words'),
      offset: z.number().int().min(0).optional().describe('Skip this many (matching) rows'),
      limit: z.number().int().min(1).max(200).optional().describe('Default 100'),
    },
    annotations: readOnly,
  }, wrap(async ({ csv, query = '', offset = 0, limit = 100 }) => {
    const f = find(await load(pool), csv), t = await open(f.id), words = query.toLowerCase().split(/\s+/).filter(Boolean);
    let rows = t.rows.map((r, i) => [i + 1, r]);
    if (words.length) rows = rows.filter(([, r]) => { const s = r.join(' ').toLowerCase(); return words.every(w => s.includes(w)); });
    const out = [];
    let size = 0;
    for (const [i, r] of rows.slice(offset, offset + limit)) {
      const line = [String(i), ...r].map(csvCell).join(',');
      size += line.length;
      if (size > 60000 && out.length) break;
      out.push(line);
    }
    const end = offset + out.length;
    return `${f.name} (id ${f.id}, on "${f.note.name}") · ${shape(t)}${words.length ? ` · ${many(rows.length, 'match').replace('matchs', 'matches')} for "${query}"` : ''}\n`
      + `Showing ${out.length ? offset + 1 : 0}–${end} of ${rows.length}${end < rows.length ? ` (next: offset ${end})` : ''}\n\n${['#', ...t.head].map(csvCell).join(',')}\n${out.join('\n')}`;
  }));

  server.registerTool('add_csv', {
    title: 'Add a CSV file',
    description: 'Save data as a CSV file in the user\'s notes. It becomes its own page in the "Data dump" section, shown as a table they can search, sort and download. '
      + 'Give folder for another section or folder, or note to put the table at the end of an existing page. To change a file that is already there, use edit_csv.',
    inputSchema: {
      name: z.string().min(1).max(160).describe('File name, e.g. "leads-dec.csv"'),
      csv: z.string().min(1).max(3500000).describe('The data as CSV. First line: column names. Quote values that contain commas, quotes or line breaks'),
      folder: z.string().optional().describe('Section or folder; default "Data dump" (made if missing)'),
      note: z.string().optional().describe('Put it at the end of this page (id or title) instead of making a new one'),
    },
    annotations: writes,
  }, wrap(async ({ name, csv, folder, note }) => {
    const file = cleanName(/\.(csv|tsv)$/i.test(name.trim()) ? name.trim().replace(/\.tsv$/i, '.csv') : name.trim() + '.csv'), t = parseGiven(csv);
    const nodes = await load(pool);
    if (note) findNote(nodes, note); else if (folder) findPlace(nodes, folder);   // fail before saving the file
    const same = all(nodes).find(f => f.name.toLowerCase() === file.toLowerCase());
    if (same) throw new UserError(`There is already a ${label([same])}. Use edit_csv to add to or replace it, or pick another name.`);
    const id = await store(file, t);
    return mutate(pool, data => {
      const now = Date.now(), by = { name: agent(), at: new Date(now).toISOString(), action: 'created' };
      if (note) {
        const n = findNote(data.nodes, note);
        n.body = (String(n.body || '').replace(/\s+$/, '') + '\n\n' + block(id, file)).replace(/^\n+/, '');
        n.updated = now;
        return `Added ${file} (id ${id}) to "${n.name}": ${shape(t)}.`;
      }
      let parent = folder ? findPlace(data.nodes, folder) : (Object.values(data.nodes).find(n => n.type === 'section' && n.name.trim().toLowerCase() === DATA_DUMP.toLowerCase()) || {}).id;
      if (parent === undefined) { parent = uid(); data.nodes[parent] = { id: parent, type: 'section', parent: null, created: now, name: DATA_DUMP }; }
      const nid = uid();
      data.nodes[nid] = { id: nid, type: 'note', name: file.replace(/\.csv$/i, ''), parent, body: block(id, file), created: now, updated: now, agent: by };
      return `Added ${file} (id ${id}) as the page "${data.nodes[nid].name}" (note id ${nid}, in ${pathOf(data.nodes, data.nodes[nid])}): ${shape(t)}.`;
    });
  }));

  server.registerTool('edit_csv', {
    title: 'Edit a CSV file',
    description: 'Change a CSV file in the notes: append rows, set single cells, delete rows, or replace everything. Several at once run in this order: set, delete_rows, append. '
      + 'For set and delete_rows, pass the file id and the "#" row numbers from a fresh read_csv. Every edit gives the file a new id (returned); the old version stays in the page\'s history. '
      + 'Delete rows or replace the file only when the user asked for that.',
    inputSchema: {
      csv: z.string().min(1).describe('The file\'s id or name, or the page it is on'),
      append: z.string().max(3500000).optional().describe('Rows to add at the end, as CSV. The first line must name the columns (any order; new names add columns)'),
      set: z.array(z.object({ row: z.number().int().min(1), column: z.string().min(1), value: z.string() })).max(1000).optional(),
      delete_rows: z.array(z.number().int().min(1)).max(5000).optional(),
      replace: z.string().max(3500000).optional().describe('New content for the whole file, as CSV with column names. Not with the others'),
    },
    annotations: { ...writes, destructiveHint: true },
  }, wrap(async ({ csv, append, set = [], delete_rows = [], replace }) => {
    if (replace !== undefined && (append !== undefined || set.length || delete_rows.length)) throw new UserError('Use replace on its own.');
    if (replace === undefined && append === undefined && !set.length && !delete_rows.length) throw new UserError('Say what to change: append, set, delete_rows or replace.');
    const f = find(await load(pool), csv);
    if ((set.length || delete_rows.length) && csv.trim() !== f.id) throw new UserError(`Row numbers only hold for one version of a file. Pass its id (${f.id}) with row numbers from a fresh read_csv.`);
    let t, did = [];
    if (replace !== undefined) { t = parseGiven(replace); did.push('replaced everything'); }
    else {
      t = await open(f.id);
      const col = name => { let i = t.head.indexOf(name); if (i < 0) i = t.head.findIndex(c => c.trim().toLowerCase() === name.trim().toLowerCase()); return i; };
      const bad = [...set.map(s => s.row), ...delete_rows].find(r => r > t.rows.length);
      if (bad) throw new UserError(`There is no row ${bad}: the file has ${many(t.rows.length, 'row')}.`);
      for (const s of set) {
        const i = col(s.column);
        if (i < 0) throw new UserError(`There is no column "${s.column}". Columns: ${t.head.join(', ')}.`);
        t.rows[s.row - 1][i] = s.value.replace(/\0/g, '');
      }
      if (set.length) did.push(`set ${many(set.length, 'cell')}`);
      if (delete_rows.length) { const gone = new Set(delete_rows); t.rows = t.rows.filter((_, i) => !gone.has(i + 1)); did.push(`deleted ${many(gone.size, 'row')}`); }
      if (append !== undefined) {
        const a = parseGiven(append);
        if (!a.rows.length) throw new UserError(`append needs the column names on its first line, then the rows. Columns: ${t.head.join(', ')}.`);
        if (t.head.length && a.head.every(c => col(c) < 0)) throw new UserError(`None of the columns in append match the file. Start it with a line of column names: ${t.head.map(csvCell).join(',')}`);
        const to = a.head.map(c => { let i = col(c); if (i < 0) { t.head.push(c); t.rows.forEach(r => r.push('')); i = t.head.length - 1; } return i; });
        a.rows.forEach(r => { const row = Array(t.head.length).fill(''); to.forEach((i, k) => { row[i] = r[k]; }); t.rows.push(row); });
        did.push(`added ${many(a.rows.length, 'row')}`);
      }
    }
    const id = await store(f.name, t);
    return mutate(pool, data => {
      let hit = 0;
      for (const n of Object.values(data.nodes)) {
        if (n.type !== 'note' || !String(n.body || '').includes(`data-id="${f.id}"`)) continue;
        n.body = n.body.replace(RE, (m, old, name) => (old === f.id ? (hit++, block(id, unesc(name))) : m));
        n.updated = Date.now();
      }
      if (!hit) throw new UserError('Someone changed that file just now, so nothing was saved. Read it again and retry.');
      return `${f.name}: ${did.join(', ')}. Now ${shape(t)} (new id ${id}).`;
    });
  }));

  // The rows of the CSV files on a page, for read_note: apps keep an old tool list until they reconnect, and those have
  // read_note but not read_csv. A page that is only its files shows up to ~45 KB; files on a written page, a taste.
  async function rowsFor(note, from = 1) {
    const files = [...String(note.body || '').matchAll(RE)].map(m => ({ id: m[1], name: unesc(m[2]) }));
    if (!files.length) return '';
    let left = String(note.body).replace(RE, '').trim() && from === 1 ? 8000 : 45000;
    const out = [];
    for (const f of files) {
      let t; try { t = await open(f.id); } catch (e) { out.push(`${f.name}: ${e.message}`); continue; }
      const lines = [];
      for (let i = from - 1; i < t.rows.length; i++) {
        const line = [String(i + 1), ...t.rows[i]].map(csvCell).join(',');
        if (line.length > left && (lines.length || left < 1000)) break;
        left -= line.length + 1; lines.push(line);
      }
      const end = from - 1 + lines.length;
      out.push(`${f.name} (id ${f.id}) · ${shape(t)}. ${lines.length ? `Rows ${from}–${end}` : 'No rows shown'} ("#" is the row number, not part of the file):\n${['#', ...t.head].map(csvCell).join(',')}\n${lines.join('\n')}`
        + (end < t.rows.length ? `\n[${many(t.rows.length - end, 'more row')}: use read_csv, or read_note with note "${note.id} rows ${end + 1}"]` : ''));
    }
    return '\n\n---\nCSV data on this page:\n' + out.join('\n\n');
  }
  return { rowsFor };
}
module.exports = { register };
