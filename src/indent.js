// Indenting lines (Tab / Shift+Tab), including across different kinds of list:
// a bullet under a to-do, a to-do under a bullet, or a plain line under the list above it.
import { Extension } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { liftListItem } from '@tiptap/pm/schema-list';

const isItem = n => !!n && (n.type.name === 'listItem' || n.type.name === 'taskItem');
const isList = n => !!n && isItem(n.firstChild);

// The innermost list items the selection covers: { depth of their list, list, from, to (indexes) }.
function selectedItems(state) {
  const { $from, $to } = state.selection;
  const range = $from.blockRange($to, n => isList(n));
  if (!range) return null;
  return { depth: range.depth, list: range.parent, from: range.startIndex, to: range.endIndex - 1 };
}

// Name of the item type the cursor is directly in ('listItem', 'taskItem' or null).
export function itemType(state) {
  const it = selectedItems(state);
  return it ? it.list.child(it.from).type.name : null;
}

const children = (node, from = 0, to = node.childCount) => {
  const out = [];
  for (let i = from; i < to; i++) out.push(node.child(i));
  return out;
};
const size = nodes => nodes.reduce((n, x) => n + x.nodeSize, 0);
// Keep the selection on the same text after its blocks moved from oldStart to newStart.
function reselect(tr, sel, oldStart, newStart) {
  const at = p => tr.doc.resolve(newStart + (p - oldStart));
  return tr.setSelection(TextSelection.between(at(sel.anchor), at(sel.head))).scrollIntoView();
}

// Move blocks (items of a list, or one plain line) to the end of the last item of the list just before them.
function nestUnderPrevious(state, dispatch, listPos, start, moved, wrapper) {
  const prev = state.doc.resolve(listPos).nodeBefore;
  if (!isList(prev)) return false;
  if (dispatch) {
    const { tr, selection } = state;
    const all = !wrapper || moved.length === wrapper.childCount;
    if (all) tr.delete(listPos, listPos + (wrapper ? wrapper.nodeSize : moved[0].nodeSize));
    else tr.delete(start, start + size(moved));
    const end = listPos - 2;                               // inside the last item, after its content
    const tail = prev.lastChild.lastChild;
    if (wrapper && tail && tail.type === wrapper.type) {   // it already has a sub-list of this kind: join it
      tr.insert(end - 1, moved);
      reselect(tr, selection, start, end - 1);
    } else if (wrapper) {
      const attrs = wrapper.type.name === 'orderedList' ? { ...wrapper.attrs, start: 1 } : wrapper.attrs;
      tr.insert(end, wrapper.type.create(attrs, moved));
      reselect(tr, selection, start, end + 1);
    } else {
      tr.insert(end, moved);
      reselect(tr, selection, start, end);
    }
    dispatch(tr);
  }
  return true;
}

// First item of a list that sits right under another kind of list: nest it there.
export function indentAcross(state, dispatch) {
  const it = selectedItems(state);
  if (!it || it.from !== 0) return false;
  const { $from } = state.selection;
  return nestUnderPrevious(state, dispatch, $from.before(it.depth), $from.start(it.depth), children(it.list, 0, it.to + 1), it.list);
}

// A plain line right under a list: make it part of the last item.
export function indentLine(state, dispatch) {
  const { $from, $to } = state.selection;
  if (!$from.sameParent($to) || $from.parent.type.name !== 'paragraph') return false;
  const pos = $from.before();
  return nestUnderPrevious(state, dispatch, pos, pos, [$from.parent], null);
}

// Outdent when the outer list is another kind: the item keeps its own kind (a bullet stays a bullet, a to-do keeps
// its checkbox) and lands right under the item it was in. What followed it stays below it, as when outdenting normally.
export function outdentAcross(state, dispatch) {
  const it = selectedItems(state);
  if (!it || it.depth < 2) return false;
  const { $from } = state.selection;
  const { list } = it, d = it.depth - 1, outer = $from.node(d), outerList = $from.node(d - 1);
  if (!isItem(outer) || outer.type === list.child(it.from).type) return false;
  if (dispatch) {
    const { tr, selection } = state;
    const moved = children(list, it.from, it.to + 1);
    const at = $from.index(d), kept = children(outer, 0, at), after = children(outer, at + 1);
    if (it.from) kept.push(list.copy(Fragment.from(children(list, 0, it.from))));
    const rest = children(list, it.to + 1);
    const last = moved.length - 1;
    if (rest.length || after.length) {
      const below = rest.length ? [list.copy(Fragment.from(rest)), ...after] : after;
      moved[last] = moved[last].copy(moved[last].content.append(Fragment.from(below)));
    }
    const oldStart = $from.posAtIndex(it.from, it.depth);
    const lifted = list.copy(Fragment.from(moved));
    const newStart = splitAround(tr, $from, d, outer.copy(Fragment.from(kept)), lifted, outerList) + 1;
    const end = newStart - 1 + lifted.nodeSize, next = tr.doc.resolve(end).nodeAfter;
    if (next && next.type === list.type) tr.join(end);      // back next to a list of its own kind: one list again
    reselect(tr, selection, oldStart, newStart);
    dispatch(tr);
  }
  return true;
}

// A further line of an item (not its first): take it out of the item. The lines after it go along, below it.
export function outdentLine(state, dispatch) {
  const { $from, $to } = state.selection;
  const d = $from.depth - 1;
  if (d < 1 || !$from.sameParent($to) || $from.parent.type.name !== 'paragraph' || !isItem($from.node(d)) || !$from.index(d)) return false;
  if (dispatch) {
    const { tr, selection } = state;
    const outer = $from.node(d), at = $from.index(d);
    const moved = Fragment.from(children(outer, at));
    const newStart = splitAround(tr, $from, d, outer.copy(Fragment.from(children(outer, 0, at))), moved, $from.node(d - 1));
    reselect(tr, selection, $from.before(), newStart);
    dispatch(tr);
  }
  return true;
}

// Replace the list around $from.node(d) with: the items up to it (ending in `item`), `middle`, then the items after it.
// Returns where `middle` starts.
function splitAround(tr, $from, d, item, middle, outerList) {
  const i = $from.index(d - 1), listPos = $from.before(d - 1);
  const first = outerList.copy(Fragment.from([...children(outerList, 0, i), item]));
  const rest = children(outerList, i + 1);
  let out = Fragment.from(first).append(Fragment.from(middle));
  if (rest.length) {
    const attrs = outerList.type.name === 'orderedList' ? { ...outerList.attrs, start: (outerList.attrs.start || 1) + i + 1 } : outerList.attrs;
    out = out.addToEnd(outerList.type.create(attrs, rest));
  }
  tr.replaceWith(listPos, listPos + outerList.nodeSize, out);
  return listPos + first.nodeSize;
}

export function outdent(state, dispatch) {
  if (outdentLine(state, dispatch) || outdentAcross(state, dispatch)) return true;
  const name = itemType(state);
  return !!name && liftListItem(state.schema.nodes[name])(state, dispatch);
}

// "- [ ] a" followed by "- b" is one list in Markdown. Split it back into a to-do list and a bulleted list when a note
// opens; otherwise the bullets come back as arrows.
export const MixedLists = Extension.create({
  name: 'mixedLists',
  addStorage() {
    return { markdown: { parse: { updateDOM(root) {
      root.querySelectorAll('ul.contains-task-list').forEach(ul => {
        const isTask = li => li.classList.contains('task-list-item');
        const items = [...ul.children];
        if (items.every(isTask)) return;
        let part = null, kind = null;
        items.forEach(li => {
          if (!part || isTask(li) !== kind) {
            kind = isTask(li);
            part = ul.cloneNode(false);
            if (kind) part.setAttribute('data-type', 'taskList');
            else { part.classList.remove('contains-task-list'); part.removeAttribute('data-type'); }
            ul.before(part);
          }
          part.append(li);
        });
        ul.remove();
      });
    } } } };
  },
});
