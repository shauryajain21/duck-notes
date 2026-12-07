// Red text: a mark you can toggle on a selection, or on the cursor so what you type next is red.
// Stored in the note's markdown as <span data-color="red">…</span>; the colour itself comes from CSS
// (softer in dark mode).
import { Mark, mergeAttributes } from '@tiptap/core';

export const RedText = Mark.create({
  name: 'redText',
  excludes: 'greyText',
  parseHTML() { return [{ tag: 'span[data-color="red"]' }]; },
  renderHTML({ HTMLAttributes }) { return ['span', mergeAttributes(HTMLAttributes, { 'data-color': 'red' }), 0]; },
  addCommands() {
    return { toggleRed: () => ({ commands }) => commands.toggleMark(this.name) };
  },
  addKeyboardShortcuts() {
    return { 'Mod-Alt-r': () => this.editor.commands.toggleRed() };
  },
});

// Grey text: for things that don't matter. Stored as <span data-color="grey">…</span>.
export const GreyText = Mark.create({
  name: 'greyText',
  excludes: 'redText',
  parseHTML() { return [{ tag: 'span[data-color="grey"]' }]; },
  renderHTML({ HTMLAttributes }) { return ['span', mergeAttributes(HTMLAttributes, { 'data-color': 'grey' }), 0]; },
  addCommands() {
    return { toggleGrey: () => ({ commands }) => commands.toggleMark(this.name) };
  },
  addKeyboardShortcuts() {
    return { 'Mod-Alt-g': () => this.editor.commands.toggleGrey() };
  },
});
