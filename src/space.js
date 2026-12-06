// Space highlights (galaxy, sun, mars, asteroid) and priority medals.
//   Highlight: <span data-hl="galaxy">…</span>
//   Medal:     <span data-medal="1"></span> at the start of a line (1 = top priority)
import { Mark, Node, mergeAttributes } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';

export const SPACE = [
  ['galaxy', 'Galaxy'], ['sun', 'Sun'], ['mars', 'Mars'], ['asteroid', 'Asteroid'],
];
const KINDS = SPACE.map(s => s[0]);

export const SpaceHighlight = Mark.create({
  name: 'spaceHighlight',
  addAttributes() {
    return { kind: { default: 'galaxy', parseHTML: el => el.getAttribute('data-hl'), renderHTML: () => ({}) } };
  },
  parseHTML() { return [{ tag: 'span[data-hl]', getAttrs: el => (KINDS.includes(el.getAttribute('data-hl')) ? null : false) }]; },
  renderHTML({ mark, HTMLAttributes }) { return ['span', mergeAttributes({ 'data-hl': mark.attrs.kind }, HTMLAttributes), 0]; },
  addCommands() {
    return {
      // Same kind again takes it off; another kind replaces it.
      toggleSpace: kind => ({ editor, commands }) => (editor.isActive(this.name, { kind })
        ? commands.unsetMark(this.name, { extendEmptyMarkRange: true })
        : commands.setMark(this.name, { kind })),
      unsetSpace: () => ({ commands }) => commands.unsetMark(this.name, { extendEmptyMarkRange: true }),
    };
  },
});

// ----- medals -----
// Shared with the page: whether clicks place medals, and a callback when the count changes.
export const priority = { active: false, onChange: () => {} };

const MEDAL_COLORS = { 1: ['#F2C94C', '#C99A1B'], 2: ['#D5DAE0', '#9AA3AD'], 3: ['#E3A16B', '#B0682E'] };
export function medalSvg(n, size = 18) {
  const [fill, edge] = MEDAL_COLORS[n] || ['#8a6a4f', '#6b5039'];
  const text = n > 99 ? '99+' : String(n);
  const fs = text.length > 2 ? 7 : text.length > 1 ? 8.5 : 10;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">`
    + `<path d="M7 1.5h4l2 6-3.2 1.6Z" fill="#5b7fd6"/><path d="M17 1.5h-4l-2 6 3.2 1.6Z" fill="#d6655b"/>`
    + `<circle cx="12" cy="14.5" r="8" fill="${fill}" stroke="${edge}" stroke-width="1.5"/>`
    + `<text x="12" y="14.6" text-anchor="middle" dominant-baseline="central" font-family="system-ui,-apple-system,sans-serif" `
    + `font-size="${fs}" font-weight="700" fill="${n <= 3 ? '#3b2f1a' : '#fff'}">${text}</text></svg>`;
}

export const Medal = Node.create({
  name: 'medal',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: false,
  addAttributes() {
    return { n: { default: 1, parseHTML: el => Math.max(1, parseInt(el.getAttribute('data-medal'), 10) || 1), renderHTML: () => ({}) } };
  },
  parseHTML() { return [{ tag: 'span[data-medal]' }]; },
  renderHTML({ node }) { return ['span', { 'data-medal': String(node.attrs.n) }]; },
  addStorage() {
    return { markdown: { serialize(state, node) { state.write(`<span data-medal="${node.attrs.n}"></span>`); }, parse: {} } };
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('span');
      dom.className = 'medal';
      dom.contentEditable = 'false';
      const draw = n => { dom.innerHTML = medalSvg(n); dom.title = `Priority ${n} · double-click to remove`; };
      draw(node.attrs.n);
      dom.addEventListener('dblclick', e => { e.preventDefault(); e.stopPropagation(); removeMedalAt(editor, getPos()); });
      // Touch screens: single-tap removes in priority mode, double-tap removes anytime.
      let lastTap = 0;
      dom.addEventListener('touchend', e => {
        const now = Date.now();
        if (priority.active || now - lastTap < 380) {
          e.preventDefault(); e.stopPropagation();
          lastTap = 0;
          removeMedalAt(editor, getPos());
        } else {
          lastTap = now;
        }
      }, { passive: false });
      return { dom, update(next) { if (next.type.name !== 'medal') return false; draw(next.attrs.n); return true; }, ignoreMutation: () => true };
    };
  },
  addProseMirrorPlugins() {
    const editor = this.editor;
    let lastTouchAt = 0;
    return [new Plugin({
      props: {
        handleDOMEvents: {
          touchstart(view, event) {
            if (!priority.active || event.touches.length !== 1) return false;
            const t = event.touches[0];
            const hit = view.posAtCoords({ left: t.clientX, top: t.clientY });
            if (!hit) return false;
            lastTouchAt = Date.now();
            event.preventDefault();
            const block = textblockAt(view.state.doc, hit.pos);
            if (!block) return true;
            const existing = medalIn(block.node);
            if (existing) removeMedalAt(editor, block.pos + 1 + existing.offset);
            else addMedal(editor, block.pos + 1);
            return true;
          },
          mousedown(view, event) {
            if (!priority.active || event.button !== 0) return false;
            if (Date.now() - lastTouchAt < 500) { event.preventDefault(); return true; }
            const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
            if (!hit) return false;
            event.preventDefault();
            const block = textblockAt(view.state.doc, hit.pos);
            if (!block) return true;
            const existing = medalIn(block.node);
            if (event.detail >= 2) { if (existing) removeMedalAt(editor, block.pos + 1 + existing.offset); return true; }
            if (!existing) addMedal(editor, block.pos + 1);
            return true;
          },
        },
      },
    })];
  },
});

function textblockAt(doc, pos) {
  const $pos = doc.resolve(Math.min(pos, doc.content.size));
  for (let d = $pos.depth; d >= 0; d--) {
    const node = $pos.node(d);
    if (node.isTextblock) return { node, pos: $pos.before(d) };
  }
  return null;
}
function medalIn(block) {
  let found = null;
  block.forEach((child, offset) => { if (!found && child.type.name === 'medal') found = { node: child, offset }; });
  return found;
}
export function medals(editor) {
  const out = [];
  editor.state.doc.descendants((node, pos) => { if (node.type.name === 'medal') out.push({ n: node.attrs.n, pos }); });
  return out;
}
export const nextMedal = editor => medals(editor).reduce((m, x) => Math.max(m, x.n), 0) + 1;
function addMedal(editor, pos) {
  const n = nextMedal(editor);
  editor.view.dispatch(editor.state.tr.insert(pos, editor.schema.nodes.medal.create({ n })));
  priority.onChange(editor);
}
// Remove one medal and close the gap: everything after it moves up a place.
export function removeMedalAt(editor, pos) {
  const node = editor.state.doc.nodeAt(pos);
  if (!node || node.type.name !== 'medal') return;
  const gone = node.attrs.n;
  let tr = editor.state.tr.delete(pos, pos + node.nodeSize);
  tr.doc.descendants((m, p) => { if (m.type.name === 'medal' && m.attrs.n > gone) tr = tr.setNodeMarkup(p, undefined, { n: m.attrs.n - 1 }); });
  editor.view.dispatch(tr);
  priority.onChange(editor);
}
export function clearMedals(editor) {
  const list = medals(editor).sort((a, b) => b.pos - a.pos);
  if (!list.length) return;
  let tr = editor.state.tr;
  list.forEach(m => { tr = tr.delete(m.pos, m.pos + 1); });
  editor.view.dispatch(tr);
  priority.onChange(editor);
}
