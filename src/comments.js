// Comments: the commented text carries a mark, stored in the note's markdown as
// <span data-comment="ID">…</span>. The threads themselves live on the note (note.comments).
import { Mark, mergeAttributes } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';

// Set by the page: what happens when commented text is clicked, or the comment shortcut is pressed.
export const commentHooks = { open: id => {}, start: editor => {} };

export const CommentMark = Mark.create({
  name: 'comment',
  inclusive: false,
  excludes: '',          // several comments can cover the same text
  addAttributes() {
    return {
      id: { default: '', parseHTML: el => el.getAttribute('data-comment') || '', renderHTML: () => ({}) },
      // Set for tasks: who the text is assigned to (claude, quack, instinct, grok).
      assignee: { default: null, parseHTML: el => el.getAttribute('data-assignee'), renderHTML: a => (a.assignee ? { 'data-assignee': a.assignee } : {}) },
    };
  },
  parseHTML() { return [{ tag: 'span[data-comment]' }]; },
  renderHTML({ mark, HTMLAttributes }) {
    return ['span', mergeAttributes({ 'data-comment': mark.attrs.id }, HTMLAttributes), 0];
  },
  addKeyboardShortcuts() {
    return { 'Mod-Alt-m': () => { commentHooks.start(this.editor); return true; } };
  },
  addProseMirrorPlugins() {
    return [new Plugin({
      props: {
        handleClick(view, pos) {
          const $pos = view.state.doc.resolve(pos);
          const marks = [...($pos.nodeAfter ? $pos.nodeAfter.marks : []), ...($pos.nodeBefore ? $pos.nodeBefore.marks : [])];
          const m = marks.find(x => x.type.name === 'comment');
          if (m) commentHooks.open(m.attrs.id);
          return false;
        },
      },
    })];
  },
});

// Ranges of the text a comment covers, in document positions.
export function commentRanges(editor, id) {
  const out = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.isText && node.marks.some(m => m.type.name === 'comment' && m.attrs.id === id)) {
      const last = out[out.length - 1];
      if (last && last.to === pos) last.to = pos + node.nodeSize; else out.push({ from: pos, to: pos + node.nodeSize });
    }
  });
  return out;
}
export function addCommentMark(editor, id, from, to, assignee) {
  const type = editor.schema.marks.comment;
  editor.view.dispatch(editor.state.tr.addMark(from, to, type.create({ id, assignee: assignee || null })));
}
export function removeCommentMark(editor, id) {
  const type = editor.schema.marks.comment;
  let tr = editor.state.tr, changed = false;
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText) return;
    node.marks.forEach(m => {
      if (m.type === type && m.attrs.id === id) { tr = tr.removeMark(pos, pos + node.nodeSize, m); changed = true; }
    });
  });
  if (changed) editor.view.dispatch(tr);
}
// Put a comment back on the first place its quoted text appears (used when reopening).
export function anchorByQuote(editor, id, quote, assignee) {
  if (!quote) return false;
  let hit = null;
  editor.state.doc.descendants((node, pos) => {
    if (hit || !node.isTextblock) return !hit;
    const text = node.textContent, i = text.indexOf(quote);
    if (i < 0) return false;
    // Map the offset inside the block's text to a document position.
    let offset = 0;
    node.forEach((child, childPos) => {
      if (hit) return;
      const len = child.isText ? child.text.length : 0;
      if (child.isText && i >= offset && i < offset + len) hit = pos + 1 + childPos + (i - offset);
      offset += len;
    });
    return false;
  });
  if (hit == null) return false;
  addCommentMark(editor, id, hit, hit + quote.length, assignee);
  return true;
}
// Mark the commented text as the active one (highlighted stronger) and scroll to it.
export function focusComment(editor, id) {
  const root = editor.view.dom;
  root.querySelectorAll('[data-comment].active').forEach(e => e.classList.remove('active'));
  const els = root.querySelectorAll(`[data-comment="${CSS.escape(id)}"]`);
  els.forEach(e => e.classList.add('active'));
  if (els[0]) els[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
  return els.length > 0;
}
