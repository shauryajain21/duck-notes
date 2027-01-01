// Notion-style markdown editor, bundled into public/editor.js by `npm run bundle`.
// Markdown shortcuts format as you type (# heading, - list, 1. list, [ ] to-do, > quote,
// ``` code, --- divider, **bold**, *italic*, `code`), and notes are stored as markdown.
// Pasting links (one or several) turns them into a grid of product cards; Cmd/Ctrl+Shift+V
// pastes a link as plain text instead.
import { Editor, Node, Extension, textInputRule, wrappingInputRule } from '@tiptap/core';
import { Plugin, TextSelection, NodeSelection } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import { TaskList, TaskItem } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from 'tiptap-markdown';
import { Highlight } from '@tiptap/extension-highlight';
import { RedText, GreyText } from './textcolor.js';
import { SpaceHighlight, Medal, SPACE, priority, medalSvg, medals, nextMedal, clearMedals } from './space.js';
import { Details, DetailsSummary, DetailsContent } from '@tiptap/extension-details';
import { Image } from './image.js';
import { LinkChip, isShopUrl } from './links.js';
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table';
import { AutoEmoji, emojiHooks } from './autoemoji.js';
import { AgentMention, SubListChoice, mentionMenu, emojiMenu } from './pickers.js';
import { BLOCKS, turnInto, currentBlock, attachSelectionToolbar, attachTouchToolbar, slashMenu, assistHooks } from './formatting.js';
import { AgentCallout, UserCallout, agentLogo, agentLabel, agentName } from './callout.js';
import { CommentMark, commentHooks, commentRanges, addCommentMark, removeCommentMark, anchorByQuote, focusComment } from './comments.js';
import { MixedLists } from './indent.js';
import { Subpage, pageHooks } from './subpage.js';
import { Countdown, daysUntil } from './countdown.js';
import { Calendar, healCalendars, mergeCalendars } from './calendar.js';
import { Csv, isCsv, csvHtml, uploadCsv, pickCsv } from './csv.js';

const URL_RE = /^https?:\/\/[^\s<>"]+$/i;
const safeUrl = u => (/^https?:\/\//i.test(u || '') ? u : '');
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
const attr = s => String(s || '').replace(/[\r\n]+/g, ' ')
  .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Cards are saved in the markdown as a small HTML block:
// <div data-type="product-list">
// <a data-type="product" href="…" data-title="…" data-image="…" data-price="…" data-site="…"></a>
// </div>
const ProductCard = Node.create({
  name: 'productCard',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      url: { default: '' }, title: { default: '' }, image: { default: '' },
      price: { default: '' }, site: { default: '' },
      loading: { default: false, rendered: false },
    };
  },
  parseHTML() {
    return [{
      tag: 'a[data-type="product"]',
      priority: 1000,
      getAttrs: el => ({
        url: safeUrl(el.getAttribute('href')), title: el.getAttribute('data-title') || '',
        image: safeUrl(el.getAttribute('data-image')), price: el.getAttribute('data-price') || '',
        site: el.getAttribute('data-site') || '',
      }),
    }];
  },
  renderHTML({ node }) {
    const a = node.attrs;
    return ['a', { 'data-type': 'product', href: a.url, 'data-title': a.title, 'data-image': a.image,
      'data-price': a.price, 'data-site': a.site }];
  },
  addStorage() {
    return { markdown: { serialize(state, node) { state.write(cardLine(node)); state.closeBlock(node); }, parse: {} } };
  },
  addNodeView() {
    return ({ node: initial, editor, getPos }) => {
      let node = initial;
      const dom = document.createElement('div');
      dom.className = 'pcard';
      dom.contentEditable = 'false';

      const draw = () => {
        const a = node.attrs, url = safeUrl(a.url);
        dom.replaceChildren();
        dom.classList.toggle('loading', !!a.loading);

        const imgBox = document.createElement('a');
        imgBox.className = 'pimg';
        imgBox.href = url; imgBox.target = '_blank'; imgBox.rel = 'noopener noreferrer';
        if (a.image) {
          const img = document.createElement('img');
          img.src = safeUrl(a.image); img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
          img.onerror = () => { img.remove(); imgBox.classList.add('noimg'); imgBox.textContent = (a.site || hostOf(url)).charAt(0).toUpperCase(); };
          imgBox.append(img);
        } else {
          imgBox.classList.add('noimg');
          imgBox.textContent = a.loading ? '' : (a.site || hostOf(url)).charAt(0).toUpperCase();
        }

        const body = document.createElement('div');
        body.className = 'pbody';
        const site = document.createElement('div');
        site.className = 'psite'; site.textContent = a.site || hostOf(url);
        const title = document.createElement('a');
        title.className = 'ptitle'; title.href = url; title.target = '_blank'; title.rel = 'noopener noreferrer';
        title.textContent = a.loading ? 'Loading…' : (a.title || url);
        body.append(site, title);
        if (a.price) {
          const price = document.createElement('div');
          price.className = 'pprice'; price.textContent = a.price;
          body.append(price);
        }

        const del = document.createElement('button');
        del.type = 'button'; del.className = 'pdel'; del.title = 'Remove'; del.textContent = '×';
        del.onclick = e => {
          e.preventDefault();
          const pos = getPos(); if (typeof pos !== 'number') return;
          const $pos = editor.state.doc.resolve(pos);
          const list = $pos.parent;
          const tr = editor.state.tr;
          // The last card takes its grid with it.
          if (list.type.name === 'productList' && list.childCount === 1) tr.delete($pos.before(), $pos.after());
          else tr.delete(pos, pos + node.nodeSize);
          editor.view.dispatch(tr);
        };
        dom.append(imgBox, body, del);
      };
      draw();

      return {
        dom,
        update(next) { if (next.type !== node.type) return false; node = next; draw(); return true; },
        stopEvent: e => !!(e.target.closest && e.target.closest('a, button')) && e.type !== 'dragstart',
        ignoreMutation: () => true,
      };
    };
  },
});

function cardLine(node) {
  const a = node.attrs;
  return `<a data-type="product" href="${attr(a.url)}" data-title="${attr(a.title)}" data-image="${attr(a.image)}" data-price="${attr(a.price)}" data-site="${attr(a.site)}"></a>`;
}

const ProductList = Node.create({
  name: 'productList',
  group: 'block',
  content: 'productCard+',
  priority: 1000,
  parseHTML() { return [{ tag: 'div[data-type="product-list"]', priority: 1000 }]; },
  renderHTML() { return ['div', { 'data-type': 'product-list' }, 0]; },
  addStorage() {
    return {
      markdown: {
        serialize(state, node) {
          const lines = [];
          node.forEach(card => lines.push(cardLine(card)));
          state.write(`<div data-type="product-list">\n${lines.join('\n')}\n</div>`);
          state.closeBlock(node);
        },
        parse: {},
      },
    };
  },
});

// Fill in a card's details from the server once it has read the page.
async function loadPreview(editor, url) {
  let data = {};
  try {
    const r = await fetch('/api/preview?url=' + encodeURIComponent(url));
    if (r.ok) data = await r.json();
  } catch (e) {}
  if (editor.isDestroyed) return;
  const tr = editor.state.tr;
  editor.state.doc.descendants((n, pos) => {
    if (n.type.name === 'productCard' && n.attrs.url === url && n.attrs.loading) {
      tr.setNodeMarkup(pos, undefined, {
        ...n.attrs, loading: false,
        title: data.title || '', image: safeUrl(data.image), price: data.price || '', site: data.site || hostOf(url),
      });
    }
  });
  if (tr.docChanged) editor.view.dispatch(tr);
}

const PasteLinks = Extension.create({
  name: 'pasteLinksAsCards',
  priority: 1000,
  addProseMirrorPlugins() {
    const editor = this.editor;
    let plainNext = false;
    return [new Plugin({
      props: {
        handleKeyDown(view, e) {
          plainNext = (e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'v';
          return false;
        },
        handlePaste(view, e) {
          const plain = plainNext; plainNext = false;
          if (plain) return false;
          const text = (e.clipboardData && e.clipboardData.getData('text/plain') || '').trim();
          if (!text) return false;
          const urls = text.split(/\s+/);
          if (!urls.every(u => URL_RE.test(u))) return false;
          if (!urls.every(isShopUrl) && urls.length === 1) return false;  // ordinary links become link chips
          const { state } = view;
          const sel = state.selection;
          const { productList, productCard, paragraph } = state.schema.nodes;
          const cards = urls.map(u => productCard.create({ url: u, site: hostOf(u), loading: true }));
          const tr = state.tr;

          if (sel instanceof NodeSelection && sel.node.type === productCard) {
            // A card is selected: add the new ones right after it, in the same grid.
            tr.insert(sel.to, cards);
          } else {
            const { $from } = sel;
            if (!sel.empty || $from.depth < 1 || $from.parent.type.spec.code) return false;
            const block = $from.parent;
            const container = $from.node($from.depth - 1), idx = $from.index($from.depth - 1);
            const before = idx > 0 ? container.child(idx - 1) : null;
            if (before && before.type === productList && block.content.size === 0) {
              // On the empty line just under a grid: grow that grid.
              tr.insert($from.before() - 1, cards);
              tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map($from.pos)));
            } else {
              // New grid, with an empty line under it for the cursor (and for the next paste).
              const list = productList.create(null, cards);
              const start = block.content.size === 0 ? $from.before() : $from.after();
              if (block.content.size === 0) tr.replaceWith($from.before(), $from.after(), [list, paragraph.create()]);
              else tr.insert(start, [list, paragraph.create()]);
              tr.setSelection(TextSelection.create(tr.doc, start + list.nodeSize + 1));
            }
          }
          view.dispatch(tr.scrollIntoView());
          [...new Set(urls)].forEach(u => loadPreview(editor, u));
          return true;
        },
      },
    })];
  },
});

// Arrow list: a bulleted list with → instead of dots. Typing -> (or → and a space) at the start of a line
// starts one; Backspace right after turns it back into text. Saved in markdown as a "+" list, so it reads as
// an ordinary list anywhere else.
const ArrowList = Node.create({
  name: 'arrowList',
  group: 'block list',
  content: 'listItem+',
  priority: 110,  // its input rule must run before Arrows turns -> into →
  addAttributes() {
    // Same tight/loose handling as the other lists, so items aren't saved with blank lines between them.
    return { tight: { default: true, parseHTML: el => el.getAttribute('data-tight') === 'true' || !el.querySelector('p'),
      renderHTML: a => (a.tight ? { class: 'tight', 'data-tight': 'true' } : {}) } };
  },
  parseHTML() { return [{ tag: 'ul[data-arrow]', priority: 60 }]; },
  renderHTML({ HTMLAttributes }) { return ['ul', { ...HTMLAttributes, 'data-arrow': '' }, 0]; },
  addCommands() {
    return { toggleArrowList: () => ({ commands }) => commands.toggleList(this.name, 'listItem') };
  },
  addInputRules() {
    return [wrappingInputRule({ find: /^\s*(->|→\s)$/, type: this.type })];
  },
  addStorage() {
    return {
      markdown: {
        serialize(state, node) { state.renderList(node, '  ', () => '+ '); },
        parse: {
          setup(md) {
            md.core.ruler.push('arrow_list', st => {
              st.tokens.forEach(t => { if (t.type === 'bullet_list_open' && t.markup === '+') t.attrSet('data-arrow', ''); });
            });
          },
        },
      },
    };
  },
});

// Routes key presses to the "/" menu while it is open.
// Typing -> makes →, <- makes ←, <-> makes ↔, => makes ⇒. Backspace right after undoes it.
const Arrows = Extension.create({
  name: 'arrows',
  addInputRules() {
    return [
      textInputRule({ find: /←>$/, replace: '↔' }),
      textInputRule({ find: /<->$/, replace: '↔' }),
      textInputRule({ find: /->$/, replace: '→' }),
      textInputRule({ find: /<-$/, replace: '←' }),
      textInputRule({ find: /=>$/, replace: '⇒' }),
    ];
  },
});

const SlashKeys = Extension.create({
  name: 'slashKeys',
  priority: 1100,
  addProseMirrorPlugins() {
    const ext = this;
    return [new Plugin({ props: { handleKeyDown: (view, e) => (ext.editor.slashKey ? ext.editor.slashKey(e) : false) } })];
  },
});

window.NotesEditor = {
  healCalendars,
  mergeCalendars,
  daysUntil,
  csv: { isCsv, html: csvHtml, upload: uploadCsv, pick: pickCsv },
  BLOCKS: BLOCKS.map(({ id, label, insertOnly }) => ({ id, label, insertOnly: !!insertOnly })),
  turnInto,
  currentBlock,
  pageHooks,
  agentLogo,
  agentLabel,
  agentName,
  space: { kinds: SPACE, priority, medalSvg, medals, nextMedal, clearMedals },
  assist: assistHooks,
  emoji: emojiHooks,
  comments: { hooks: commentHooks, ranges: commentRanges, add: addCommentMark, remove: removeCommentMark, anchorByQuote, focus: focusComment },
  create(element, markdown, onChange, opts = {}) {
    const editor = new Editor({
      element,
      editable: !opts.readOnly,
      extensions: [
        ArrowList,
        Arrows,
        SlashKeys,
        AgentCallout,
        UserCallout,
        Subpage,
        Countdown,
        Calendar,
        Csv,
        Highlight,
        RedText,
        GreyText,
        SpaceHighlight,
        Medal,
        CommentMark,
        Details.configure({ persist: true, HTMLAttributes: { class: 'toggle' } }),
        DetailsSummary,
        DetailsContent,
        StarterKit.configure({
          heading: { levels: [1, 2, 3] },
          link: false,
          // Arrow lists get the same Backspace/Delete handling as bullets (back to the previous item).
          listKeymap: { listTypes: [
            { itemName: 'listItem', wrapperNames: ['bulletList', 'orderedList', 'arrowList'] },
            { itemName: 'taskItem', wrapperNames: ['taskList'] },
          ] },
        }),
        TaskList,
        MixedLists,
        TaskItem.configure({ nested: true }),
        Image,
        LinkChip.configure({ autolink: true, linkOnPaste: true, openOnClick: false }),
        Table.configure({ resizable: false, HTMLAttributes: { class: 'note-table' } }),
        TableRow,
        TableHeader,
        TableCell,
        AgentMention,
        SubListChoice,
        AutoEmoji,
        ProductList,
        ProductCard,
        PasteLinks,
        Placeholder.configure({
          includeChildren: true,
          placeholder: ({ editor, node }) => {
            if (editor.isEmpty) return "Start writing, type '/' for blocks, or paste shopping links…";
            if (node.type.name === 'heading') return 'Heading ' + node.attrs.level;
            if (node.type.name === 'detailsSummary') return 'Toggle';
            if (node.type.name === 'paragraph') return "Type '/' for blocks";
            return '';
          },
        }),
        Markdown.configure({ html: true, tightLists: true, linkify: true, breaks: true, transformPastedText: true }),
      ],
      content: healCalendars(markdown || ''),
      // Keep the caret clear of the phone keyboard bar (about 50px) when scrolling it into view.
      editorProps: { scrollMargin: { top: 16, bottom: 72, left: 0, right: 0 }, scrollThreshold: { top: 16, bottom: 72, left: 0, right: 0 } },
      onUpdate: ({ editor }) => onChange(editor.storage.markdown.getMarkdown()),
    });
    if (opts.readOnly) return editor;
    attachSelectionToolbar(editor);
    attachTouchToolbar(editor);
    const menus = [slashMenu(editor), mentionMenu(editor), emojiMenu(editor)];
    editor.slashKey = e => menus.some(onKey => onKey(e));
    // Cards saved before their details arrived: fetch them again.
    editor.state.doc.descendants(n => {
      if (n.type.name === 'productCard' && n.attrs.url && !n.attrs.title && !n.attrs.image) {
        editor.commands.command(({ tr, state }) => {
          state.doc.descendants((m, pos) => { if (m === n) tr.setNodeMarkup(pos, undefined, { ...m.attrs, loading: true }); });
          return true;
        });
        loadPreview(editor, n.attrs.url);
      }
    });
    return editor;
  },
};
