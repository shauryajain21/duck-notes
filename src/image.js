// Images in notes: Markdown ![alt](src) shows as a picture block. Sources may be web links or
// data:image/… (charts agents draw as SVG). Pictures can't run scripts, so SVG data is safe here.
import { Node, mergeAttributes } from '@tiptap/core';

const SAFE = /^(https?:\/\/|\/(?!\/)|data:image\/(png|jpe?g|gif|webp|avif|svg\+xml)[;,])/i;
export const safeImageSrc = src => typeof src === 'string' && SAFE.test(src.trim());

export const Image = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return { src: { default: null }, alt: { default: null }, title: { default: null } };
  },
  parseHTML() {
    return [{ tag: 'img[src]', getAttrs: el => (safeImageSrc(el.getAttribute('src')) ? null : false) }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['img', mergeAttributes({ class: 'note-img', loading: 'lazy', draggable: 'false' }, HTMLAttributes)];
  },
  addStorage() {
    return {
      markdown: {
        serialize(state, node) {
          const { src, alt, title } = node.attrs;
          // Brackets and parentheses would end the Markdown early: percent-encode them (same picture).
          const url = String(src || '').replace(/[()<> ]/g, c => encodeURIComponent(c));
          state.write(`![${String(alt || '').replace(/[[\]\n]/g, ' ')}](${url}${title ? ` "${String(title).replace(/"/g, "'")}"` : ''})`);
          state.closeBlock(node);
        },
        parse: {
          // markdown-it refuses data:image/svg+xml links by default; allow them for images only.
          setup(md) {
            if (md.__notesImages) return;
            md.__notesImages = true;
            const base = md.validateLink;
            md.validateLink = url => base(url) || /^data:image\/svg\+xml[;,]/i.test(String(url).trim());
          },
        },
      },
    };
  },
});
