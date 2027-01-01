// "::" in front of a line or phrase becomes an emoji that fits it: "::book flights" → "✈️ book flights".
// Typed before existing text it is replaced right away; typed first, it is replaced once you leave the line.
// Only a "::" you type is ever touched: pasted or older text (std::vector, CSS ::before) stays as it is.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { closeHistory } from '@tiptap/pm/history';
import { emojiByWord } from './pickers.js';

// Set by the page: what to say when no emoji could be picked.
export const emojiHooks = { failed: () => {} };

const key = new PluginKey('autoEmoji');
let nextId = 1;

async function pickEmoji(text) {
  try {
    const r = await fetch('/api/emoji', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
    if (r.ok) { const { emoji } = await r.json(); if (emoji) return emoji; }
  } catch (e) {}
  return emojiByWord(text);   // offline, or no key on the server
}

// The words after the marker, up to the end of its line, and whether the cursor is still on that line.
function phraseAt(state, mark) {
  const $to = state.doc.resolve(mark.to), block = $to.parent;
  if (!block.isTextblock || state.doc.textBetween(mark.from, mark.to) !== '::') return null;
  let end = $to.end();
  block.forEach((child, offset) => {
    const pos = $to.start() + offset;
    if (child.type.name === 'hardBreak' && pos >= mark.to && pos < end) end = pos;
  });
  const { from, to } = state.selection;
  return { text: state.doc.textBetween(mark.to, end, ' ', ' ').trim(), here: from >= mark.from && to <= end };
}

export const AutoEmoji = Extension.create({
  name: 'autoEmoji',
  addProseMirrorPlugins() {
    const marks = state => key.getState(state).find();
    const drop = (view, id) => view.dispatch(view.state.tr.setMeta(key, { drop: id }));

    const fill = async (view, mark, text) => {
      view.dispatch(view.state.tr.setMeta(key, { busy: mark.spec.id }));
      const emoji = await pickEmoji(text.slice(0, 300));
      if (view.isDestroyed) return;
      const now = marks(view.state).find(m => m.spec.id === mark.spec.id);
      if (!now) return;
      if (!emoji || view.state.doc.textBetween(now.from, now.to) !== '::') { drop(view, mark.spec.id); if (!emoji) emojiHooks.failed(); return; }
      const next = view.state.doc.textBetween(now.to, Math.min(now.to + 1, view.state.doc.resolve(now.to).end()));
      // Its own undo step, so ⌘Z brings the "::" back and nothing else.
      view.dispatch(closeHistory(view.state.tr).insertText(emoji + (/^\s/.test(next) ? '' : ' '), now.from, now.to).setMeta(key, { drop: mark.spec.id }));
    };

    // Look at every waiting "::" and fill the ones that are ready.
    const settle = (view, left = false) => {
      if (view.isDestroyed || view.composing) return;
      for (const m of marks(view.state)) {
        if (m.spec.busy) continue;
        const p = phraseAt(view.state, m);
        if (!p) drop(view, m.spec.id);
        else if (p.here && !left && !m.spec.before) continue;
        else if (/[\p{L}\p{N}]/u.test(p.text)) fill(view, m, p.text);
        else if (!p.here) drop(view, m.spec.id);
      }
    };

    return [new Plugin({
      key,
      state: {
        init: () => DecorationSet.empty,
        apply(tr, set) {
          set = set.map(tr.mapping, tr.doc);
          const meta = tr.getMeta(key);
          if (!meta) return set;
          const make = (from, to, spec) => Decoration.inline(from, to, { class: 'emoji-wait' + (spec.busy ? ' busy' : '') }, spec);
          if (meta.add) return set.add(tr.doc, [make(meta.add.from, meta.add.to, { id: nextId++, before: meta.add.before })]);
          const hit = set.find().filter(d => d.spec.id === (meta.drop || meta.busy));
          set = set.remove([...hit]);   // a copy: remove() empties the array it is given
          return meta.busy ? set.add(tr.doc, hit.map(d => make(d.from, d.to, { ...d.spec, busy: true }))) : set;
        },
      },
      props: {
        decorations: state => key.getState(state),
        handleTextInput(view, from, to, text) {
          if (!text.endsWith(':')) return false;
          const $from = view.state.doc.resolve(from), block = $from.parent;
          if (!block.isTextblock || block.type.spec.code || $from.marks().some(m => m.type.spec.code)) return false;
          const before = block.textBetween(0, $from.parentOffset, undefined, '￼') + text;
          if (!/(?:^|\s)::$/.test(before)) return false;
          // Let the ":" land first, then mark the pair.
          setTimeout(() => {
            if (view.isDestroyed) return;
            const { doc, selection } = view.state, end = selection.from;
            if (!selection.empty || end < 2 || selection.$from.parentOffset < 2 || doc.textBetween(end - 2, end) !== '::') return;
            const p = phraseAt(view.state, { from: end - 2, to: end });
            if (!p || p.text.startsWith(':')) return;
            view.dispatch(view.state.tr.setMeta(key, { add: { from: end - 2, to: end, before: /[\p{L}\p{N}]/u.test(p.text) } }));
          }, 0);
          return false;
        },
        handleDOMEvents: { blur: view => { setTimeout(() => settle(view, true), 0); return false; } },
      },
      view: () => ({ update: view => { if (marks(view.state).some(m => !m.spec.busy)) setTimeout(() => settle(view), 0); } }),
    })];
  },
});
