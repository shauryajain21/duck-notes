// Images in notes: Markdown ![alt](src) shows as a picture block. Sources may be web links or
// data:image/… (charts agents draw as SVG). Pictures can't run scripts, so SVG data is safe here.
import { Node, mergeAttributes } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';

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
  addCommands() {
    return {
      // Ask for a picture file and insert it at the cursor.
      pickImage: () => ({ editor }) => {
        const input = document.createElement('input');
        input.type = 'file'; input.accept = 'image/*';
        input.onchange = () => { if (input.files[0]) uploadInto(editor, input.files[0], editor.state.selection.from); };
        input.click();
        return true;
      },
    };
  },
  addProseMirrorPlugins() {
    const editor = this.editor;
    const files = list => [...(list || [])].filter(f => /^image\//.test(f.type));
    return [new Plugin({
      props: {
        handlePaste(view, e) {
          const imgs = files(e.clipboardData && e.clipboardData.files);
          if (!imgs.length) return false;
          e.preventDefault();
          imgs.forEach(f => uploadInto(editor, f, view.state.selection.from));
          return true;
        },
        handleDrop(view, e) {
          const imgs = files(e.dataTransfer && e.dataTransfer.files);
          if (!imgs.length) return false;
          e.preventDefault();
          const at = view.posAtCoords({ left: e.clientX, top: e.clientY });
          imgs.forEach(f => uploadInto(editor, f, at ? at.pos : view.state.selection.from));
          return true;
        },
      },
    })];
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

// Shrink big photos in the browser (longest side 1800px), upload, then put the picture in the page.
async function shrink(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size < 400 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 2 * 1024 * 1024) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise(r => c.toBlob(r, type, 0.86));
    return blob && blob.size < file.size ? blob : file;
  } catch (e) { return file; }
}
export async function uploadInto(editor, file, pos) {
  const holder = editor.schema.nodes.image.create({ src: URL.createObjectURL(file), alt: 'Uploading…' });
  const at = Math.min(pos, editor.state.doc.content.size);
  editor.view.dispatch(editor.state.tr.insert(at, holder));
  const findHolder = () => { let p = null; editor.state.doc.descendants((n, q) => { if (p === null && n.type.name === 'image' && n.attrs.src === holder.attrs.src) p = q; }); return p; };
  try {
    const body = await shrink(file);
    const r = await fetch('/api/images', { method: 'POST', headers: { 'Content-Type': body.type || file.type }, body });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.url) throw new Error(j.error || 'Upload failed');
    const p = findHolder();
    if (p !== null) editor.view.dispatch(editor.state.tr.setNodeMarkup(p, undefined, { src: j.url, alt: (file.name || '').replace(/\.[a-z0-9]+$/i, '') || null, title: null }));
  } catch (e) {
    const p = findHolder();
    if (p !== null) editor.view.dispatch(editor.state.tr.delete(p, p + 1));
    alert(`Couldn't add that picture: ${e.message}`);
  }
}
