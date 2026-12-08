// Links as mention chips: the site's logo and a short name. Pasting a bare link puts in the page's title.
// Double-click a link: a small box offers to fetch more (summary, key points, full notes); Claude reads the
// page on the server and the result lands in a fold-out block under the line.
// Shopping links still become product cards (see PasteLinks in editor.js).
import Link from '@tiptap/extension-link';
import { Plugin, TextSelection } from '@tiptap/pm/state';

const SHOP_HOSTS = /(^|\.)(amazon\.[a-z.]+|amzn\.to|etsy\.com|ebay\.[a-z.]+|walmart\.com|target\.com|bestbuy\.com|ikea\.com|zara\.com|hm\.com|nike\.com|adidas\.[a-z.]+|uniqlo\.com|aliexpress\.com|shein\.com|wayfair\.com|costco\.com|homedepot\.com|lowes\.com|sephora\.com|ulta\.com|asos\.com|nordstrom\.com|everlane\.com|allbirds\.com|ssense\.com|farfetch\.com|net-a-porter\.com|mrporter\.com|myshopify\.com|apple\.com\/shop)$/i;
const SHOP_PATH = /\/(dp|gp\/product|products?|item|itm|ip|p|shop|buy)\//i;
export function isShopUrl(u) {
  try { const url = new URL(u); return SHOP_HOSTS.test(url.hostname) || /^(shop|store)\./i.test(url.hostname) || SHOP_PATH.test(url.pathname); }
  catch (e) { return false; }
}
const hostName = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return u; } };
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const favUrl = href => { try { return `/api/favicon?url=${encodeURIComponent(new URL(href).origin)}`; } catch (e) { return ''; } };

export const LinkChip = Link.extend({
  inclusive: false,
  renderHTML({ HTMLAttributes }) {
    const href = HTMLAttributes.href || '';
    const internal = /^(\/|#)/.test(href) || href.startsWith(location.origin);
    const fav = !internal && /^https?:/i.test(href) ? favUrl(href) : '';
    return ['a', { ...HTMLAttributes, class: 'link-chip', ...(fav ? { style: `--fav:url("${fav}")` } : {}) }, 0];
  },
  addProseMirrorPlugins() {
    const editor = this.editor;
    const parent = this.parent ? this.parent() : [];
    return [...parent, new Plugin({
      props: {
        // A single non-shopping link pasted on its own: a chip with the page's title.
        handlePaste(view, e) {
          const text = (e.clipboardData && e.clipboardData.getData('text/plain') || '').trim();
          if (!/^https?:\/\/[^\s<>"]+$/i.test(text) || isShopUrl(text)) return false;
          const { state } = view, sel = state.selection;
          if (!sel.empty || sel.$from.parent.type.spec.code) return false;
          const label = hostName(text);
          const mark = state.schema.marks.link.create({ href: text });
          const from = sel.from;
          view.dispatch(state.tr.insert(from, state.schema.text(label, [mark])).insertText(' ', from + label.length));
          fetch('/api/preview?url=' + encodeURIComponent(text)).then(r => (r.ok ? r.json() : null)).then(p => {
            const title = p && p.title && p.title.trim();
            if (!title || title === label) return;
            // Find our placeholder link (same href, text still the host) and put the title in.
            let at = null;
            editor.state.doc.descendants((n, pos) => { if (at === null && n.isText && n.text === label && n.marks.some(m => m.type.name === 'link' && m.attrs.href === text)) at = pos; });
            if (at === null) return;
            const short = title.length > 70 ? title.slice(0, 68).trim() + '…' : title;
            editor.view.dispatch(editor.state.tr.replaceWith(at, at + label.length, editor.state.schema.text(short, [mark])));
          }).catch(() => {});
          return true;
        },
        handleDOMEvents: {
          // One click opens the link. Tiptap's own openOnClick calls window.open on mouseup, which the Mac
          // app's WebKit blocks as a pop-up; following a real link during the click gets through everywhere.
          click(view, e) {
            const a = e.target.closest && e.target.closest('a[href]');
            if (!a || e.button !== 0 || e.detail > 1 || e.shiftKey || !view.dom.contains(a)) return false;
            const sel = window.getSelection();
            if (sel && !sel.isCollapsed && sel.toString().trim()) return false;  // finishing a text selection
            e.preventDefault();
            openHref(a.getAttribute('href'));
            return true;
          },
          dblclick(view, e) {
            const a = e.target.closest && e.target.closest('a.link-chip');
            if (!a || !/^https?:/i.test(a.getAttribute('href') || '')) return false;
            e.preventDefault();
            fetchBox(editor, a);
            return true;
          },
        },
      },
    })];
  },
});

function openHref(href) {
  if (!href) return;
  // Links to your own pages and tasks (/#page=…, #thread=…) open right here, not in a new window: a new
  // window loads the whole app again (and, in the Mac app, opens your browser).
  let url = null;
  try { url = new URL(href, location.href); } catch (e) {}
  if (url && url.origin === location.origin) {
    if (/(page|thread)=/.test(url.hash)) location.hash = url.hash;
    return;
  }
  const t = document.createElement('a');
  t.href = href; t.target = '_blank'; t.rel = 'noopener noreferrer'; t.hidden = true;
  document.body.append(t); t.click(); t.remove();
}

// The "fetch more?" box under a link.
let box = null;
function fetchBox(editor, a) {
  if (box) box.remove();
  const href = a.getAttribute('href'), name = a.textContent.trim() || hostName(href);
  box = document.createElement('div');
  box.className = 'fetchbox';
  box.innerHTML = `<div class="fb-h"><img class="fb-fav" src="${esc(favUrl(href))}" alt="" onerror="this.style.display='none'"><span>Fetch more from <b>${esc(hostName(href))}</b>?</span></div>
    <div class="fb-sub">Claude reads the page and adds it under this line.</div>
    <div class="fb-btns"><button data-m="summary" class="on">Summary</button><button data-m="points">Key points</button><button data-m="full">Full notes</button></div>
    <div class="fb-foot"><a href="${esc(href)}" target="_blank" rel="noopener">Open link ↗</a><button class="fb-x" data-x>Not now</button></div>`;
  document.body.append(box);
  const r = a.getBoundingClientRect();
  box.style.left = Math.max(8, Math.min(r.left, innerWidth - box.offsetWidth - 8)) + 'px';
  box.style.top = (r.bottom + 8 + box.offsetHeight > innerHeight ? Math.max(8, r.top - box.offsetHeight - 8) : r.bottom + 8) + 'px';
  const close = () => { if (box) { box.remove(); box = null; } document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', onKey, true); };
  const outside = e => { if (box && !box.contains(e.target)) close(); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  setTimeout(() => { document.addEventListener('mousedown', outside, true); document.addEventListener('keydown', onKey, true); }, 0);
  box.querySelector('[data-x]').onclick = close;
  box.querySelectorAll('[data-m]').forEach(b => { b.onclick = () => run(b.dataset.m, b); });
  box.querySelector('[data-m]').focus();

  async function run(mode, btn) {
    box.querySelectorAll('[data-m]').forEach(b => { b.disabled = true; });
    btn.textContent = 'Reading the page…';
    // Where the result goes: after the top-level block holding the link.
    let linkPos = null;
    try { linkPos = editor.view.posAtDOM(a, 0); } catch (e) {}
    try {
      const r = await fetch('/api/link/fetch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: href, mode }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Could not fetch that link.');
      const html = editor.storage.markdown.parser.parse(j.markdown || '');
      const label = { summary: 'Summary', points: 'Key points', full: 'Notes' }[mode] || 'Summary';
      const block = `<details open><summary>🔗 ${esc(label)} · ${esc(j.title || name)}</summary><div data-type="detailsContent">${html}</div></details>`;
      const doc = editor.state.doc;
      const $p = doc.resolve(Math.min(Math.max(linkPos ?? editor.state.selection.from, 0), doc.content.size));
      const at = $p.depth >= 1 ? $p.after(1) : doc.content.size;
      editor.chain().focus().insertContentAt(at, block).run();
      close();
    } catch (e) {
      btn.textContent = e.message.length > 60 ? 'Couldn’t fetch it' : e.message;
      btn.title = e.message;
      setTimeout(() => { if (box) box.querySelectorAll('[data-m]').forEach(b => { b.disabled = false; }); }, 400);
    }
  }
}
