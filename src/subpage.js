// Subpage block: a page inside a page. The child is a normal note whose parent is this note;
// the block shows its icon and current title and opens it on click.
// Stored in markdown as one HTML line: <div data-type="subpage" data-id="…"></div>
import { Node } from '@tiptap/core';

// Set by the page (index.html): how to look up, open and create pages.
export const pageHooks = {
  info: id => null,          // -> { title, icon: Element } or null if the page is gone
  open: id => {},
  create: () => null,        // -> new child page id
};

const cleanId = id => (/^[A-Za-z0-9_-]{1,64}$/.test(id || '') ? id : '');

export const Subpage = Node.create({
  name: 'subpage',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() { return { id: { default: '' } }; },
  parseHTML() {
    return [{ tag: 'div[data-type="subpage"]', priority: 1000, getAttrs: el => ({ id: cleanId(el.getAttribute('data-id')) }) }];
  },
  renderHTML({ node }) { return ['div', { 'data-type': 'subpage', 'data-id': node.attrs.id }]; },
  addStorage() {
    return {
      markdown: {
        serialize(state, node) {
          state.write(`<div data-type="subpage" data-id="${cleanId(node.attrs.id)}"></div>`);
          state.closeBlock(node);
        },
        parse: {},
      },
    };
  },
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div');
      dom.className = 'subpage';
      dom.contentEditable = 'false';
      const draw = () => {
        const info = pageHooks.info(node.attrs.id);
        dom.replaceChildren();
        dom.classList.toggle('gone', !info);
        const icon = document.createElement('span');
        icon.className = 'subpage-icon';
        if (info && info.icon) icon.append(info.icon);
        const title = document.createElement('span');
        title.className = 'subpage-title';
        title.textContent = info ? (info.title || 'Untitled') : 'Deleted page';
        dom.append(icon, title);
        dom.title = info ? 'Open page' : 'This page was deleted. You can bring it back from Deleted.';
      };
      draw();
      dom.addEventListener('click', e => {
        if (e.detail > 1) return;
        if (pageHooks.info(node.attrs.id)) { e.preventDefault(); pageHooks.open(node.attrs.id); }
      });
      return {
        dom,
        update(next) { if (next.type !== node.type) return false; node = next; draw(); return true; },
        stopEvent: e => e.type === 'click' || e.type === 'mousedown',
        ignoreMutation: () => true,
      };
    };
  },
});
