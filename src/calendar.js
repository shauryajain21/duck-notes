// Calendar block: a week shown as a list, or a month shown as a table. Every day takes text, and any date can be
// circled. The text belongs to the date, so switching view or moving to another week or month keeps it.
// Stored in markdown as one HTML block, a line per day that has something (so edits to different days merge):
//   <div data-type="calendar" data-view="week" data-start="2026-12-21">
//   <p data-day="2026-12-22" data-circle="1">Gym<br>Dinner with Sam</p>
//   </div>
// data-start is any day inside the week or month on show. No blank lines inside: they would end the HTML block.
import { Node } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';

const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const cleanDay = s => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') && ymd(parse(s)) === s ? s : '');
const today = () => ymd(new Date());
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
const monday = s => addDays(s, -((parse(s).getDay() + 6) % 7));
const monthStart = (s, n = 0) => { const d = parse(s); return ymd(new Date(d.getFullYear(), d.getMonth() + n, 1)); };
const fmt = (s, opts) => parse(s).toLocaleDateString(undefined, opts);
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const clean = attrs => ({ view: attrs.view === 'month' ? 'month' : 'week', start: cleanDay(attrs.start) || today(), days: attrs.days || {} });
// Only days with something in them are kept.
const filled = days => Object.keys(days).filter(k => cleanDay(k) && (days[k].text.trim() || days[k].circle)).sort();

// Repair a calendar whose lines got mixed up, so it can never swallow the text below it: a second opening line
// (two devices switched its view at once and the merge kept both) or a missing </div> (an agent's slip).
export function healCalendars(md) {
  if (!String(md || '').includes('data-type="calendar"')) return md;
  const out = [];
  let inside = false, code = false;
  for (const line of String(md).split('\n')) {
    if (!inside && /^\s*(```|~~~)/.test(line)) code = !code;
    if (code) { out.push(line); continue; }
    if (/^\s*<div data-type="calendar"[^>]*>\s*$/.test(line)) { if (!inside) out.push(line); inside = true; continue; }
    if (inside && /^\s*<\/div>\s*$/.test(line)) inside = false;
    else if (inside && !/^\s*<p data-day=/.test(line)) { out.push('</div>', ...(line.trim() ? [''] : [])); inside = false; }
    out.push(line);
  }
  if (inside) out.push('</div>');
  return out.join('\n');
}

// Two devices (or you and an agent) changed the same page: merge its calendars day by day, and leave everything
// else to mergeLines. Only days both sides changed keep both texts. Works when each side still has every calendar.
const BLOCK = /^<div data-type="calendar"[^>\n]*>\n(?:<p data-day=[^\n]*\n)*<\/div>$/gm;
export function mergeCalendars(base, mine, theirs, mergeLines) {
  const texts = [base, mine, theirs].map(t => healCalendars(String(t || ''))), found = texts.map(t => t.match(BLOCK) || []);
  const n = found[0].length;
  if (!n || found.some(f => f.length !== n)) return healCalendars(mergeLines(...texts));
  const pick = (b, m, t) => (m === b ? t : t === b || m === t ? m : null);   // null: both changed it
  const merged = found[0].map((_, i) => {
    const [b, m, t] = found.map(f => {
      const lines = f[i].split('\n').slice(0, -1), days = {};
      lines.slice(1).forEach(l => { const k = (l.match(/data-day="([^"]*)"/) || [])[1]; days[k] = days[k] ? days[k] + '\n' + l : l; });
      return { open: lines[0], days };
    });
    const out = [pick(b.open, m.open, t.open) || m.open];
    for (const k of [...new Set([m, t].flatMap(x => Object.keys(x.days)))].sort()) {
      const v = pick(b.days[k], m.days[k], t.days[k]);
      if (v === null) out.push(...[m.days[k], t.days[k]].filter(Boolean)); else if (v) out.push(v);
    }
    return out.concat('</div>').join('\n');
  });
  const mark = i => `\u0000calendar ${i}\u0000`;
  const rest = mergeLines(...texts.map(t => { let i = 0; return t.replace(BLOCK, () => mark(i++)); }));
  return rest.replace(/\u0000calendar (\d+)\u0000/g, (_, i) => merged[i]);
}

function readDays(el) {
  const days = {};
  el.querySelectorAll('[data-day]').forEach(p => {
    const k = cleanDay(p.getAttribute('data-day'));
    if (!k) return;
    const c = p.cloneNode(true);
    c.querySelectorAll('br').forEach(b => b.replaceWith('\n'));
    const text = c.textContent, was = days[k];
    // The same day twice (two devices wrote on it at once): keep both texts.
    days[k] = { text: was && was.text && was.text !== text ? [was.text, text].filter(Boolean).join('\n') : text, circle: p.hasAttribute('data-circle') || !!(was && was.circle) };
  });
  return days;
}

const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const btn = (cls, text, label, fn) => { const b = h('button', cls, text); b.type = 'button'; if (label) { b.title = label; b.setAttribute('aria-label', label); } b.onclick = fn; return b; };
// A loose pen loop that overshoots where it started, like circling a date on a paper calendar.
const RING = '<svg class="cald-ring" viewBox="0 0 40 36" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path pathLength="100" d="M27 4.5C18 1 5.5 5.5 3.6 16.2 1.9 26.4 11.5 33.6 21.6 33 31.8 32.4 38 25.3 37 16.6 36 8 26.5 2.6 15.5 4.8"/></svg>';

let focusNext = false;   // set when a calendar is inserted: put the cursor in today
export function insertCalendar(editor, view) {
  const { $from, to, node } = editor.state.selection;
  const block = { type: 'calendar', attrs: { view, start: today(), days: {} } };
  const empty = !node && $from.parent.isTextblock && $from.parent.content.size === 0 && $from.depth >= 1;
  focusNext = true;
  editor.chain().focus().insertContentAt(node ? to : empty ? { from: $from.before(), to: $from.after() } : $from.after(), block).run();
  focusNext = false;
}

export const Calendar = Node.create({
  name: 'calendar',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() { return { view: { default: 'week' }, start: { default: '' }, days: { default: {} } }; },
  parseHTML() {
    return [{ tag: 'div[data-type="calendar"]', priority: 1000,
      getAttrs: el => clean({ view: el.getAttribute('data-view'), start: el.getAttribute('data-start'), days: readDays(el) }) }];
  },
  renderHTML({ node }) {
    const { view, start, days } = clean(node.attrs);
    return ['div', { 'data-type': 'calendar', 'data-view': view, 'data-start': start }, ...filled(days).map(k =>
      ['p', { 'data-day': k, ...(days[k].circle ? { 'data-circle': '1' } : {}) }, ...days[k].text.split('\n').flatMap((t, i) => [...(i ? [['br']] : []), ...(t ? [t] : [])])])];
  },
  renderText({ node }) {
    const { days } = clean(node.attrs);
    return filled(days).map(k => `${fmt(k, { weekday: 'short', month: 'short', day: 'numeric' })}: ${days[k].text.trim() || '(circled)'}`).join('\n');
  },
  addStorage() {
    return { markdown: {
      serialize(state, node) {
        const { view, start, days } = clean(node.attrs);
        const lines = [`<div data-type="calendar" data-view="${view}" data-start="${start}">`,
          ...filled(days).map(k => `<p data-day="${k}"${days[k].circle ? ' data-circle="1"' : ''}>${esc(days[k].text.trimEnd()).replace(/\r?\n/g, '<br>')}</p>`)];
        lines.forEach(l => { state.write(l); state.ensureNewLine(); });
        state.write('</div>');
        state.closeBlock(node);
      },
      parse: {},
    } };
  },
  addProseMirrorPlugins() {
    // Typing while the whole calendar is selected would replace it; ignore that (⌫ still deletes it).
    return [new Plugin({ props: { handleTextInput: view => !!view.state.selection.node && view.state.selection.node.type.name === 'calendar' } })];
  },
  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = h('div', 'cald'); dom.contentEditable = 'false';
      const wantFocus = focusNext;
      let a = clean(node.attrs), cells = new Map(), shownToday = '', picked = '', panel = null;
      const get = k => a.days[k] || { text: '', circle: false };
      const set = (attrs, quiet) => {
        const pos = typeof getPos === 'function' ? getPos() : null;
        if (pos == null || !editor.isEditable) return;
        const tr = editor.state.tr;
        // Moving around isn't something to undo, and mustn't get in the way of undoing what you wrote before it.
        if (quiet) { for (const k in attrs) tr.setNodeAttribute(pos, k, attrs[k]); tr.setMeta('addToHistory', false); }
        else tr.setNodeMarkup(pos, undefined, { ...a, ...attrs });
        editor.view.dispatch(tr);
      };
      // In a read-only page (History) you can still look around; it just isn't saved.
      const go = attrs => { if (editor.isEditable) set(attrs, true); else { a = { ...a, ...attrs }; draw(); } };
      const setDay = (k, patch) => {
        const days = { ...a.days, [k]: { ...get(k), ...patch } };
        if (!days[k].text && !days[k].circle) delete days[k];
        set({ days });
      };
      const range = () => {
        if (a.view === 'week') { const s = monday(a.start); return Array.from({ length: 7 }, (_, i) => addDays(s, i)); }
        const out = [], first = monthStart(a.start), next = monthStart(a.start, 1);
        for (let d = monday(first); d < next; d = addDays(d, 7)) for (let i = 0; i < 7; i++) out.push(addDays(d, i));
        return out;
      };
      const move = n => {
        if (a.view === 'week') { go({ start: addDays(a.start, 7 * n) }); return; }
        const m = monthStart(a.start, n);
        go({ start: m === monthStart(today()) ? today() : m });
      };
      const title = () => {
        if (a.view === 'month') return fmt(a.start, { month: 'long', year: 'numeric' });
        const s = monday(a.start), e = addDays(s, 6), sameMonth = s.slice(0, 7) === e.slice(0, 7);
        return `${fmt(s, { month: 'short', day: 'numeric' })} – ${sameMonth ? parse(e).getDate() : fmt(e, { month: 'short', day: 'numeric' })}${e.slice(0, 4) !== today().slice(0, 4) ? `, ${e.slice(0, 4)}` : ''}`;
      };
      const toggle = k => {
        const on = !get(k).circle;
        setDay(k, { circle: on });
        if (on) [cells.get(k), panel].forEach(c => { if (c && c.key === k && c.num) { c.num.classList.add('drawing'); setTimeout(() => c.num.classList.remove('drawing'), 500); } });
      };
      const number = k => {
        const b = btn('cald-num', '', '', e => { e.stopPropagation(); toggle(k); });
        b.append(h('span', '', String(parse(k).getDate()))); b.insertAdjacentHTML('beforeend', RING);
        b.tabIndex = -1; b.disabled = !editor.isEditable;
        return b;
      };
      const field = k => {
        // The wrapper repeats the text invisibly, so the box grows with what you write.
        const wrap = h('div', 'cald-in'), t = h('textarea');
        t.rows = 1; t.readOnly = !editor.isEditable; t.spellcheck = true;
        t.placeholder = editor.isEditable ? 'Add text' : '';
        t.setAttribute('aria-label', fmt(k, { weekday: 'long', month: 'long', day: 'numeric' }));
        t.oninput = () => { wrap.dataset.v = t.value; setDay(k, { text: t.value }); };
        t.onkeydown = e => {
          if (e.isComposing) return;
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); t.blur(); const p = getPos(); if (p != null) editor.chain().setNodeSelection(p).focus().run(); return; }
          if (e.key === 'Enter' && e.altKey) { e.preventDefault(); e.stopPropagation(); toggle(k); return; }
          // ↑ ↓ at the edge of the text go to the day above or below.
          const step = a.view === 'week' ? 1 : 7;
          if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || t.selectionStart !== t.selectionEnd) return;
          const to = e.key === 'ArrowUp' && !t.value.slice(0, t.selectionStart).includes('\n') ? -step
            : e.key === 'ArrowDown' && !t.value.slice(t.selectionStart).includes('\n') ? step : 0;
          const c = to && !(panel && panel.input === t) && cells.get(addDays(k, to));
          // In a narrow month cell a long line wraps: only leave from its very start or end.
          if (!c || (t.clientHeight > 30 && t.selectionStart !== (to < 0 ? 0 : t.value.length))) return;
          e.preventDefault(); c.input.focus(); c.input.setSelectionRange(c.input.value.length, c.input.value.length);
        };
        wrap.append(t);
        return { wrap, input: t };
      };
      const compact = () => !!panel && panel.el.offsetParent !== null;   // narrow month: tap a day, write below the table
      const pick = (k, focus) => {
        picked = k;
        panel.el.replaceChildren();
        const f = field(k), top = h('div', 'cald-panel-h', fmt(k, { weekday: 'long', month: 'long', day: 'numeric' }));
        const c = btn('cald-circle', '', '', () => toggle(k)); c.disabled = !editor.isEditable;
        top.append(c); panel.el.append(top, f.wrap);
        Object.assign(panel, { key: k, wrap: f.wrap, input: f.input, circle: c });
        cells.forEach((x, d) => x.el.classList.toggle('picked', d === k));
        patch();
        if (focus && editor.isEditable) f.input.focus();
      };
      // Bring what's on show in line with the data, touching only what differs (the cursor stays where it is).
      const patch = () => {
        const all = [...cells.values()]; if (panel && panel.key) all.push(panel);
        all.forEach(c => {
          const d = get(c.key);
          if (c.input.value !== d.text) c.input.value = d.text;
          c.wrap.dataset.v = d.text;
          if (c.el !== (panel && panel.el)) { c.el.classList.toggle('circled', !!d.circle); c.el.classList.toggle('has', !!d.text.trim()); }
          if (c.num) { c.num.setAttribute('aria-pressed', String(!!d.circle)); c.num.title = d.circle ? 'Remove the circle' : 'Circle this date (⌥↵ while writing)'; c.num.setAttribute('aria-label', `${d.circle ? 'Remove the circle from' : 'Circle'} ${fmt(c.key, { month: 'long', day: 'numeric' })}`); }
          if (c.circle) c.circle.textContent = d.circle ? 'Remove circle' : 'Circle date';
        });
      };
      function draw() {
        const t = shownToday = today(), month = a.view === 'month', list = range();
        dom.replaceChildren(); cells = new Map(); panel = null;
        dom.className = 'cald ' + a.view + (dom.classList.contains('ProseMirror-selectednode') ? ' ProseMirror-selectednode' : '');
        const head = h('div', 'cald-head'), nav = h('div', 'cald-nav'), seg = h('div', 'cald-seg');
        if (!list.includes(t) || (month && a.start.slice(0, 7) !== t.slice(0, 7))) nav.append(btn('cald-now', 'Today', '', () => go({ start: today() })));
        nav.append(btn('cald-arrow', '‹', month ? 'Previous month' : 'Previous week', () => move(-1)), btn('cald-arrow', '›', month ? 'Next month' : 'Next week', () => move(1)));
        [['week', 'Week'], ['month', 'Month']].forEach(([v, l]) => { const b = btn('', l, '', () => { if (a.view !== v) go({ view: v }); }); b.setAttribute('aria-pressed', String(a.view === v)); seg.append(b); });
        head.append(h('div', 'cald-title', title()), nav, seg);
        const body = h('div', 'cald-body');
        if (month) { const names = h('div', 'cald-names'); list.slice(0, 7).forEach(k => names.append(h('div', '', fmt(k, { weekday: 'short' })))); dom.append(head, names, body); }
        else dom.append(head, body);
        list.forEach(k => {
          const el = h('div', 'cald-day'), num = number(k), f = field(k), wd = parse(k).getDay();
          el.classList.toggle('today', k === t);
          el.classList.toggle('weekend', wd === 0 || wd === 6);
          el.classList.toggle('other', month && k.slice(0, 7) !== a.start.slice(0, 7));
          if (!month) { const w = h('div', 'cald-when'); w.append(num, h('span', 'cald-wd', fmt(k, { weekday: 'short' }))); el.append(w, f.wrap); }
          else el.append(num, f.wrap);
          // Anywhere in the day starts writing.
          el.onclick = e => { if (compact()) pick(k, true); else if (e.target !== f.input) { f.input.focus(); f.input.setSelectionRange(f.input.value.length, f.input.value.length); } };
          body.append(el);
          cells.set(k, { key: k, el, num, ...f });
        });
        if (month) {
          panel = { el: h('div', 'cald-panel') };
          dom.append(panel.el);
          pick(cells.has(picked) ? picked : list.includes(t) ? t : monthStart(a.start), false);
        } else patch();
      }
      draw();
      // After the editor has taken its own focus back from the "/" menu.
      if (wantFocus) setTimeout(() => { const c = cells.get(today()); if (!c || !dom.isConnected) return; if (compact()) { if (matchMedia('(hover: hover)').matches) panel.input.focus(); } else c.input.focus(); }, 60);
      const timer = setInterval(() => { if (shownToday !== today() && !dom.contains(document.activeElement)) draw(); }, 60000);
      return {
        dom,
        update(next) {
          if (next.type !== node.type) return false;
          node = next;
          const was = a; a = clean(next.attrs);
          if (was.view !== a.view || was.start !== a.start) draw(); else patch();
          return true;
        },
        // Everything inside is the calendar's own; the title selects or drags the block.
        stopEvent: e => !/^(drag|drop)/.test(e.type) && !(e.target.closest && e.target.closest('.cald-title')),
        ignoreMutation: () => true,
        destroy() { clearInterval(timer); },
      };
    };
  },
});
