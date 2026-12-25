// CSV block: a spreadsheet file kept in a page, shown as a table you can search, sort and download.
// Stored in markdown as one HTML line: <div data-type="csv" data-id="…" data-name="spending.csv"></div>
// The file itself lives on the server (files.js). Drop, paste or pick a .csv to add one.
import { Node } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { parseCsv, toNumber } from '../csvparse.js';

const cleanId = id => (/^[A-Za-z0-9_-]{1,64}$/.test(id || '') ? id : '');
const cleanName = s => String(s || '').replace(/[<>"\n\r]/g, ' ').trim().slice(0, 160) || 'data.csv';
const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
export const isCsv = f => !!f && (/\.(csv|tsv)$/i.test(f.name || '') || /^text\/(csv|tab-separated-values)$/i.test(f.type || ''));
export const csvHtml = f => `<div data-type="csv" data-id="${cleanId(f.id)}" data-name="${esc(cleanName(f.name))}"></div>`;

// Files saved by older Excel versions aren't UTF-8: read them as Windows text so accents survive.
function decode(buf) {
  const b = new Uint8Array(buf);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { return new TextDecoder('windows-1252').decode(buf); }
}
export async function uploadCsv(file) {
  const text = decode(await file.arrayBuffer());
  if (!parseCsv(text).head.length) throw new Error('that file is empty.');
  const r = await fetch('/api/files?name=' + encodeURIComponent(file.name || 'data.csv'), { method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: new Blob([text]) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw new Error(j.error || 'the upload failed.');
  return j;
}
async function insertFiles(editor, list, pos) {
  for (const f of list) {
    try {
      const j = await uploadCsv(f);
      if (editor.isDestroyed) return;
      editor.commands.insertContentAt(Math.min(pos, editor.state.doc.content.size), { type: 'csv', attrs: { id: j.id, name: cleanName(j.name) } });
    } catch (e) { alert(`Couldn't add ${f.name}: ${e.message}`); }
  }
}
export function pickCsv(then) {
  const input = document.createElement('input');
  input.type = 'file'; input.multiple = true; input.accept = '.csv,.tsv,text/csv,text/tab-separated-values,text/comma-separated-values';
  input.onchange = () => { const l = [...input.files].filter(isCsv); if (l.length) then(l); else if (input.files.length) alert('Pick a .csv file. Excel files need saving as CSV first.'); };
  input.click();
}

const cache = new Map();   // file id -> promise of { head, rows, numeric }
function load(id) {
  if (!cache.has(id)) {
    const p = fetch('/api/files/' + id).then(async r => {
      if (!r.ok) throw new Error(r.status === 404 ? 'This file is gone.' : 'Couldn’t load this file.');
      const t = parseCsv(await r.text());
      // A column is numeric when nearly every filled cell reads as a number.
      t.numeric = t.head.map((_, i) => { const v = t.rows.slice(0, 500).map(x => x[i]).filter(x => x.trim()); return v.length > 0 && v.filter(x => toNumber(x) !== null).length >= v.length * 0.9; });
      return t;
    });
    p.catch(() => cache.delete(id));
    cache.set(id, p);
  }
  return cache.get(id);
}
const STEP = 200;
const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

export const Csv = Node.create({
  name: 'csv',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() { return { id: { default: '' }, name: { default: 'data.csv' } }; },
  parseHTML() {
    return [{ tag: 'div[data-type="csv"]', priority: 1000, getAttrs: el => ({ id: cleanId(el.getAttribute('data-id')), name: cleanName(el.getAttribute('data-name')) }) }];
  },
  renderHTML({ node }) { return ['div', { 'data-type': 'csv', 'data-id': node.attrs.id, 'data-name': node.attrs.name }]; },
  addStorage() {
    return { markdown: { serialize(state, node) { state.write(csvHtml(node.attrs)); state.closeBlock(node); }, parse: {} } };
  },
  addCommands() {
    return { pickCsv: () => ({ editor }) => { pickCsv(l => insertFiles(editor, l, editor.state.selection.to)); return true; } };
  },
  addProseMirrorPlugins() {
    const editor = this.editor;
    const take = (e, list, pos) => { const l = [...(list || [])].filter(isCsv); if (!l.length) return false; e.preventDefault(); insertFiles(editor, l, pos); return true; };
    return [new Plugin({ props: {
      // Typing while the table itself is selected would replace it; ignore that (⌫ still deletes it).
      handleTextInput: view => !!view.state.selection.node && view.state.selection.node.type.name === 'csv',
      handlePaste: (view, e) => take(e, e.clipboardData && e.clipboardData.files, view.state.selection.to),
      handleDrop: (view, e) => { const at = view.posAtCoords({ left: e.clientX, top: e.clientY }); return take(e, e.dataTransfer && e.dataTransfer.files, at ? at.pos : view.state.selection.to); },
    } })];
  },
  addNodeView() {
    return ({ node }) => {
      const dom = h('div', 'csvb'); dom.contentEditable = 'false';
      let query = '', sort = -1, dir = 1, shown = STEP, timer = 0;
      const head = h('div', 'csvb-head'), info = h('div', 'csvb-info');
      const name = h('div', 'csvb-name'), meta = h('div', 'csvb-meta', 'Loading…');
      info.append(name, meta);
      const find = h('input', 'csvb-find'); find.type = 'search'; find.placeholder = 'Search rows'; find.setAttribute('aria-label', 'Search rows');
      const dl = h('a', 'csvb-dl', 'Download'); dl.setAttribute('download', '');
      head.append(info, find, dl);
      const wrap = h('div', 'csvb-wrap'), more = h('button', 'csvb-more'); more.type = 'button';
      dom.append(head, wrap, more);
      const draw = async () => {
        const id = node.attrs.id;
        name.textContent = node.attrs.name; dl.href = '/api/files/' + id;
        let t;
        try { t = await load(id); } catch (e) { meta.textContent = e.message; find.hidden = more.hidden = true; return; }
        if (id !== node.attrs.id) return;
        const q = query.trim().toLowerCase();
        let rows = q ? t.rows.filter(r => r.some(c => c.toLowerCase().includes(q))) : t.rows;
        if (sort >= 0) {
          const num = t.numeric[sort];
          rows = [...rows].sort((a, b) => {
            const x = a[sort], y = b[sort];
            if (!x.trim() || !y.trim()) return (x.trim() ? 0 : 1) - (y.trim() ? 0 : 1);   // blanks last either way
            return dir * (num ? (toNumber(x) ?? 0) - (toNumber(y) ?? 0) : x.localeCompare(y, undefined, { numeric: true }));
          });
        }
        const n = v => v.toLocaleString();
        meta.textContent = q ? `${n(rows.length)} of ${n(t.rows.length)} rows match` : `${n(t.rows.length)} ${t.rows.length === 1 ? 'row' : 'rows'} · ${t.head.length} ${t.head.length === 1 ? 'column' : 'columns'}`;
        const table = h('table'), thead = h('thead'), htr = h('tr'), body = h('tbody');
        t.head.forEach((c, i) => {
          const th = h('th', t.numeric[i] ? 'num' : ''), b = h('button', '', c + (sort === i ? (dir > 0 ? ' ↑' : ' ↓') : '')); b.type = 'button'; b.title = 'Sort by ' + c;
          b.onclick = () => { if (sort !== i) { sort = i; dir = 1; } else if (dir > 0) dir = -1; else sort = -1; draw(); };
          th.setAttribute('aria-sort', sort !== i ? 'none' : dir > 0 ? 'ascending' : 'descending');
          th.append(b); htr.append(th);
        });
        rows.slice(0, shown).forEach(r => { const tr = h('tr'); r.forEach((c, i) => { const td = h('td', t.numeric[i] ? 'num' : '', c); if (c.length > 40) td.title = c; tr.append(td); }); body.append(tr); });
        thead.append(htr); table.append(thead, body);
        const x = wrap.scrollLeft; wrap.replaceChildren(table); wrap.scrollLeft = x;
        more.hidden = rows.length <= shown;
        more.textContent = `Show more (${n(rows.length - shown)} left)`;
      };
      find.oninput = () => { clearTimeout(timer); timer = setTimeout(() => { query = find.value; shown = STEP; draw(); }, 120); };
      more.onclick = () => { shown += STEP; draw(); };
      draw();
      return {
        dom,
        update(next) { if (next.type !== node.type) return false; const changed = next.attrs.id !== node.attrs.id || next.attrs.name !== node.attrs.name; node = next; if (changed) draw(); return true; },
        // Clicks in the table, search and buttons are the table's own; the title selects or drags the block.
        stopEvent: e => !/^(drag|drop)/.test(e.type) && !(e.target.closest && e.target.closest('.csvb-info')),
        ignoreMutation: () => true,
        destroy() { clearTimeout(timer); },
      };
    };
  },
});
