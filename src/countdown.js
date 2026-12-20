// Countdown block: a widget that shows how many days are left until a date ("57 days until Feb 15").
// Stored in markdown as one HTML line: <div data-type="countdown" data-date="2027-02-15" data-label="Feb 15"></div>
// Click it to change the date or the label. It recounts every time the page is shown (and hourly while open).
import { Node } from '@tiptap/core';

const cleanDate = d => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d : '');
const cleanLabel = s => String(s || '').replace(/[<>"\n]/g, '').trim().slice(0, 60);
const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const localToday = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export function daysUntil(date) { return Math.round((parse(date) - localToday()) / 86400000); }
const nice = (date, opts) => parse(date).toLocaleDateString(undefined, opts);

export const Countdown = Node.create({
  name: 'countdown',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() { return { date: { default: '' }, label: { default: '' } }; },
  parseHTML() {
    return [{ tag: 'div[data-type="countdown"]', priority: 1000,
      getAttrs: el => ({ date: cleanDate(el.getAttribute('data-date')), label: cleanLabel(el.getAttribute('data-label')) }) }];
  },
  renderHTML({ node }) { return ['div', { 'data-type': 'countdown', 'data-date': node.attrs.date, 'data-label': node.attrs.label }]; },
  addStorage() {
    return {
      markdown: {
        serialize(state, node) {
          state.write(`<div data-type="countdown" data-date="${cleanDate(node.attrs.date)}" data-label="${esc(cleanLabel(node.attrs.label))}"></div>`);
          state.closeBlock(node);
        },
        parse: {},
      },
    };
  },
  addCommands() {
    return { insertCountdown: (attrs = {}) => ({ commands }) => commands.insertContent({ type: 'countdown', attrs: { date: cleanDate(attrs.date), label: cleanLabel(attrs.label) } }) };
  },
  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div');
      dom.className = 'countdown';
      dom.contentEditable = 'false';
      let editing = !node.attrs.date;
      const set = attrs => {
        const pos = typeof getPos === 'function' ? getPos() : null;
        if (pos == null || !editor.isEditable) return;
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }));
      };
      const draw = () => {
        dom.replaceChildren();
        const { date, label } = node.attrs;
        if (editing && editor.isEditable) {
          dom.classList.add('editing');
          const f = document.createElement('div'); f.className = 'cd-form';
          const di = document.createElement('input'); di.type = 'date'; di.value = date || ''; di.className = 'cd-date';
          const li = document.createElement('input'); li.type = 'text'; li.placeholder = 'What is it? e.g. Launch, Feb 15'; li.value = label || ''; li.className = 'cd-label';
          const ok = document.createElement('button'); ok.type = 'button'; ok.className = 'cd-ok'; ok.textContent = 'Done';
          const save = () => { if (!cleanDate(di.value)) { di.focus(); return; } editing = false; set({ date: di.value, label: cleanLabel(li.value) }); draw(); };
          ok.onclick = e => { e.stopPropagation(); save(); };   // don't let this click reopen the editor
          [di, li].forEach(x => { x.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); save(); } if (e.key === 'Escape' && date) { editing = false; draw(); } }; });
          const h = document.createElement('div'); h.className = 'cd-form-h'; h.textContent = '⏳ Countdown to…';
          f.append(h, di, li, ok);
          dom.append(f);
          setTimeout(() => (date ? li : di).focus(), 0);
          return;
        }
        dom.classList.remove('editing');
        if (!date) { dom.textContent = 'Countdown: no date set'; return; }
        const n = daysUntil(date);
        const what = label || nice(date, { month: 'short', day: 'numeric' });
        const big = document.createElement('div'); big.className = 'cd-num';
        const cap = document.createElement('div'); cap.className = 'cd-cap';
        const sub = document.createElement('div'); sub.className = 'cd-sub';
        if (n > 0) { big.textContent = String(n); cap.textContent = `${n === 1 ? 'day' : 'days'} until ${what}`; }
        else if (n === 0) { big.textContent = '🎉'; cap.textContent = `${what} is today`; }
        else { big.textContent = String(-n); cap.textContent = `${-n === 1 ? 'day' : 'days'} since ${what}`; dom.classList.add('past'); }
        const weeks = Math.floor(Math.abs(n) / 7), rest = Math.abs(n) % 7;
        sub.textContent = nice(date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
          + (Math.abs(n) >= 7 ? ` · ${weeks} ${weeks === 1 ? 'week' : 'weeks'}${rest ? ` ${rest} ${rest === 1 ? 'day' : 'days'}` : ''}` : '');
        const txt = document.createElement('div'); txt.className = 'cd-txt'; txt.append(cap, sub);
        dom.append(big, txt);
        dom.title = editor.isEditable ? 'Click to change the date' : '';
      };
      draw();
      dom.addEventListener('click', () => { if (!editing && editor.isEditable) { editing = true; draw(); } });
      const timer = setInterval(() => { if (!editing) draw(); }, 3600000);
      return {
        dom,
        update(next) { if (next.type !== node.type) return false; node = next; if (!editing) draw(); return true; },
        stopEvent: e => editing || e.type === 'click' || e.type === 'mousedown',
        ignoreMutation: () => true,
        destroy() { clearInterval(timer); },
      };
    };
  },
});
