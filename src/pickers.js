// Menus that pop up while typing:
//   @  mention an agent (Claude, Quack, Instinct, Grok). Finish the line and press Enter: it becomes a task for them.
//   :  insert an emoji (":fire" → 🔥). "::" picks one for you: see autoemoji.js.
// A mention is stored in the note's markdown as <span data-mention="claude" data-task="c123"></span>.
import { Node, Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { agentLogo, agentName } from './callout.js';
import { commentHooks } from './comments.js';
import { itemType, indentAcross, indentLine, outdent, outdentAcross } from './indent.js';

export const AGENT_PICKS = [['claude', 'Claude'], ['quack', 'Quack'], ['instinct', 'Instinct'], ['grok', 'Grok']];
const cleanAgent = a => (AGENT_PICKS.some(([w]) => w === a) ? a : 'claude');
const cleanTask = t => (/^c[a-z0-9]{1,20}$/i.test(t || '') ? t : '');

export const AgentMention = Node.create({
  name: 'agentMention',
  priority: 1000,  // its Enter handler must run before lists split the line
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      agent: { default: 'claude', parseHTML: el => cleanAgent(el.getAttribute('data-mention')), renderHTML: () => ({}) },
      task: { default: '', parseHTML: el => cleanTask(el.getAttribute('data-task')), renderHTML: () => ({}) },
    };
  },
  parseHTML() { return [{ tag: 'span[data-mention]' }]; },
  renderHTML({ node }) {
    return ['span', { 'data-mention': node.attrs.agent, ...(node.attrs.task ? { 'data-task': node.attrs.task } : {}) }];
  },
  addStorage() {
    return {
      markdown: {
        serialize(state, node) {
          state.write(`<span data-mention="${cleanAgent(node.attrs.agent)}"${node.attrs.task ? ` data-task="${cleanTask(node.attrs.task)}"` : ''}></span>`);
        },
        parse: {},
      },
    };
  },
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('span');
      dom.className = 'mention' + (node.attrs.task ? ' sent' : '');
      dom.dataset.agent = node.attrs.agent;
      dom.contentEditable = 'false';
      dom.innerHTML = agentLogo(node.attrs.agent);
      dom.append(document.createTextNode(agentName(node.attrs.agent)));
      dom.title = node.attrs.task ? `Task for ${agentName(node.attrs.agent)} · click to open` : `Finish the line and press Enter to send it to ${agentName(node.attrs.agent)}`;
      dom.addEventListener('click', () => { if (node.attrs.task) commentHooks.open(node.attrs.task); });
      return { dom };
    };
  },
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [new Plugin({
      props: {
        // Enter at the end of a line with an unsent mention: turn the line into a task for that agent.
        handleKeyDown(view, e) {
          if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return false;
          const { $from, empty } = view.state.selection;
          if (!empty || !$from.parent.isTextblock) return false;
          let mention = null;
          $from.parent.forEach((child, offset) => { if (!mention && child.type.name === 'agentMention' && !child.attrs.task) mention = { child, pos: $from.start() + offset }; });
          if (!mention) return false;
          const text = $from.parent.textContent.trim();
          if (!text) return false;
          const id = commentHooks.mention && commentHooks.mention(editor, { from: $from.start(), to: $from.end(), quote: text, agent: mention.child.attrs.agent });
          if (id) view.dispatch(view.state.tr.setNodeMarkup(mention.pos, undefined, { ...mention.child.attrs, task: id }));
          return false;  // let Enter carry on and start the next line
        },
      },
    })];
  },
});

// ----- the shared pop-up -----
function picker(editor, { pattern, list, render, choose, head }) {
  let box = null, items = [], index = 0, range = null, dismissedAt = -1;
  const close = () => { if (box) { box.remove(); box = null; } range = null; };
  const highlight = () => {
    if (!box) return;
    [...box.querySelectorAll('.bm-item')].forEach((b, i) => b.classList.toggle('active', i === index));
    const act = box.querySelector('.bm-item.active');
    if (act) act.scrollIntoView({ block: 'nearest' });
  };
  const pick = i => { const r = range, it = items[i]; close(); if (r && it) choose(it, r); };
  const check = () => {
    const { state, view } = editor;
    const sel = state.selection;
    if (!editor.isFocused || !sel.empty || editor.isActive('codeBlock')) return close();
    const $from = sel.$from;
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼');
    const m = pattern.exec(before);
    if (!m) { dismissedAt = -1; return close(); }
    const query = m[1].toLowerCase();
    const from = $from.pos - m[1].length - 1;
    if (from === dismissedAt) return close();
    const found = list(query);
    if (!found.length) return close();
    const same = box && range && range.from === from && items.join('|') === found.join('|');
    range = { from, to: $from.pos };
    if (same) return;
    if (box) box.remove();
    items = found; index = 0;
    box = document.createElement('div');
    box.className = 'blockmenu floating picker';
    const h = document.createElement('div'); h.className = 'bm-head'; h.textContent = head(query); box.append(h);
    items.forEach((it, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'bm-item';
      render(it, b);
      b.onmousedown = e => e.preventDefault();
      b.onclick = () => pick(i);
      box.append(b);
    });
    document.body.append(box);
    const c = view.coordsAtPos(from), w = box.offsetWidth, hgt = box.offsetHeight;
    const vv = window.visualViewport, vh = vv ? vv.offsetTop + vv.height : innerHeight;
    box.style.left = Math.max(8, Math.min(c.left, innerWidth - w - 8)) + 'px';
    box.style.top = (c.bottom + 8 + hgt > vh - 8 ? Math.max(8, c.top - hgt - 8) : c.bottom + 8) + 'px';
    highlight();
  };
  editor.on('transaction', check);
  editor.on('blur', () => setTimeout(() => { if (!editor.isFocused) close(); }, 150));
  editor.on('destroy', close);
  return e => {
    if (!box) return false;
    if (e.key === 'ArrowDown') { index = (index + 1) % items.length; highlight(); return true; }
    if (e.key === 'ArrowUp') { index = (index - 1 + items.length) % items.length; highlight(); return true; }
    if (e.key === 'Enter' || e.key === 'Tab') { pick(index); return true; }
    if (e.key === 'Escape') { dismissedAt = range ? range.from : -1; close(); return true; }
    return false;
  };
}

export function mentionMenu(editor) {
  return picker(editor, {
    pattern: /(?:^|\s)@([a-z]{0,12})$/i,
    head: () => 'Ask an agent',
    list: q => AGENT_PICKS.filter(([w, name]) => !q || w.startsWith(q) || name.toLowerCase().startsWith(q)).map(([w]) => w),
    render: (w, b) => {
      const ic = document.createElement('span'); ic.className = 'bm-icon'; ic.innerHTML = agentLogo(w);
      const lab = document.createElement('span'); lab.className = 'bm-label'; lab.textContent = agentName(w);
      const hint = document.createElement('span'); hint.className = 'bm-hint'; hint.textContent = 'type the task, then ↵';
      b.append(ic, lab, hint);
    },
    choose: (w, r) => editor.chain().focus().deleteRange(r).insertContent([{ type: 'agentMention', attrs: { agent: w } }, { type: 'text', text: ' ' }]).run(),
  });
}

// A compact emoji list: [emoji, words].
const EMOJI = [
  ['😀', 'grin smile happy'], ['😂', 'joy laugh lol'], ['🙂', 'smile slight'], ['😊', 'blush happy'], ['😍', 'love heart eyes'],
  ['🤔', 'think hmm'], ['😅', 'sweat phew'], ['😭', 'cry sob'], ['😴', 'sleep tired'], ['😎', 'cool sunglasses'],
  ['🥳', 'party celebrate'], ['🤯', 'mind blown wow'], ['😬', 'grimace oops'], ['🙃', 'upside down'], ['😤', 'angry huff'],
  ['🙏', 'pray thanks please'], ['👍', 'thumbs up yes ok +1'], ['👎', 'thumbs down no -1'], ['👏', 'clap applause'], ['🙌', 'raised hands yay'],
  ['👀', 'eyes look'], ['💪', 'muscle strong'], ['🤝', 'handshake deal'], ['✌️', 'peace victory'], ['👋', 'wave hi hello'],
  ['❤️', 'heart love red'], ['🧡', 'heart orange'], ['💛', 'heart yellow'], ['💚', 'heart green'], ['💙', 'heart blue'], ['💜', 'heart purple'],
  ['🔥', 'fire hot lit'], ['✨', 'sparkles magic'], ['⭐', 'star'], ['🌟', 'star glow'], ['⚡', 'zap lightning'], ['💥', 'boom'],
  ['✅', 'check done yes'], ['☑️', 'checkbox'], ['❌', 'x cross no wrong'], ['⚠️', 'warning caution'], ['❗', 'exclamation important'], ['❓', 'question'],
  ['💡', 'idea bulb'], ['📌', 'pin'], ['📍', 'location pin'], ['🎯', 'target goal'], ['🚀', 'rocket launch ship'], ['🏆', 'trophy win'],
  ['🎉', 'tada party congrats'], ['🎁', 'gift present'], ['🎂', 'cake birthday'], ['☕', 'coffee'], ['🍕', 'pizza'], ['🍺', 'beer'],
  ['📝', 'memo note write'], ['📚', 'books read'], ['📖', 'book'], ['📅', 'calendar date'], ['🗓️', 'calendar spiral'], ['⏰', 'alarm clock'],
  ['⏳', 'hourglass wait'], ['📈', 'chart up growth'], ['📉', 'chart down'], ['📊', 'bar chart stats'], ['💰', 'money bag'], ['💸', 'money fly spend'],
  ['💳', 'card credit'], ['🛒', 'cart shopping'], ['🛍️', 'shopping bags'], ['🏠', 'house home'], ['🏢', 'office building'], ['✈️', 'plane travel flight'],
  ['🚗', 'car'], ['🌍', 'earth world globe'], ['☀️', 'sun sunny'], ['🌙', 'moon night'], ['🌧️', 'rain'], ['❄️', 'snow cold'],
  ['🌱', 'seedling grow plant'], ['🌸', 'blossom flower'], ['🦆', 'duck'], ['🐶', 'dog'], ['🐱', 'cat'], ['🦄', 'unicorn'],
  ['🧠', 'brain think'], ['🤖', 'robot bot ai'], ['💻', 'laptop computer'], ['📱', 'phone mobile'], ['⌨️', 'keyboard'], ['🔗', 'link'],
  ['🔒', 'lock locked'], ['🔑', 'key'], ['🔍', 'search magnifier'], ['🛠️', 'tools build'], ['⚙️', 'gear settings'], ['🐛', 'bug'],
  ['📦', 'package box'], ['📣', 'megaphone announce'], ['💬', 'speech chat comment'], ['📧', 'email mail'], ['📞', 'phone call'], ['🎧', 'headphones music'],
  ['🎵', 'music note'], ['🎬', 'movie film'], ['📷', 'camera photo'], ['🎨', 'art palette'], ['🏃', 'run running'], ['🧘', 'yoga meditate calm'],
  ['💤', 'zzz sleep'], ['🍀', 'clover luck'], ['🌈', 'rainbow'], ['🔔', 'bell notify'], ['🔕', 'mute bell'], ['🧹', 'broom clean'],
  ['🗑️', 'trash delete'], ['➡️', 'arrow right'], ['⬅️', 'arrow left'], ['⬆️', 'arrow up'], ['⬇️', 'arrow down'], ['🔄', 'repeat refresh'],
  ['➕', 'plus add'], ['➖', 'minus'], ['💯', 'hundred 100 perfect'], ['🆕', 'new'], ['🆗', 'ok'], ['🟢', 'green circle'], ['🟡', 'yellow circle'], ['🔴', 'red circle'],
];
// The first emoji one of the text's words names ("coffee with Sam" → ☕), or ''.
export function emojiByWord(text) {
  for (const w of text.toLowerCase().match(/[a-z]{3,}/g) || []) {
    const hit = EMOJI.find(([, words]) => words.split(' ').some(x => x === w || x + 's' === w));
    if (hit) return hit[0];
  }
  return '';
}
export function emojiMenu(editor) {
  return picker(editor, {
    pattern: /(?:^|\s):([a-z0-9_+-]{1,16})$/i,
    head: q => `Emoji matching “${q}”`,
    list: q => EMOJI.filter(([, w]) => w.split(' ').some(x => x.startsWith(q))).slice(0, 8).map(([e]) => e),
    render: (e, b) => {
      const ic = document.createElement('span'); ic.className = 'bm-icon bm-emoji'; ic.textContent = e;
      const lab = document.createElement('span'); lab.className = 'bm-label'; lab.textContent = ':' + EMOJI.find(x => x[0] === e)[1].split(' ')[0] + ':';
      b.append(ic, lab);
    },
    choose: (e, r) => editor.chain().focus().deleteRange(r).insertContent(e).run(),
  });
}

// Tab in a bulleted, numbered or arrow list: indent, then offer what the sub-list should be.
// 1 / 2 / 3 (or click) picks; anything else keeps the same kind as the list above.
const SUB_KINDS = [['bulletList', '•', 'Bullets', 'toggleBulletList'], ['arrowList', '→', 'Arrows', 'toggleArrowList'], ['orderedList', '1.', 'Numbers', 'toggleOrderedList']];
export const SubListChoice = Extension.create({
  name: 'subListChoice',
  priority: 1050,
  addKeyboardShortcuts() {
    return {
      // Tab never sends the cursor out of the page: it indents when it can, and otherwise does nothing.
      Tab: () => {
        const editor = this.editor;
        if (editor.isActive('table')) return false;                       // tables: next cell
        if (editor.isActive('codeBlock')) { editor.view.dispatch(editor.state.tr.insertText('  ')); return true; }
        const { state, view } = editor, type = itemType(state);           // the innermost item, so mixed lists work
        if (indentLine(state, view.dispatch)) return true;
        if (!type) return true;
        if (editor.can().sinkListItem(type)) editor.chain().focus().sinkListItem(type).run();
        else if (!indentAcross(state, view.dispatch)) return true;
        if (type === 'listItem') showChoice(editor);
        return true;
      },
      'Shift-Tab': () => {
        const editor = this.editor;
        if (editor.isActive('table')) return false;                       // tables: previous cell
        outdent(editor.state, editor.view.dispatch);
        return true;
      },
      // Enter on an empty line of a mixed list steps out one level, like in any other list.
      Enter: () => {
        const { state, view } = this.editor, { $from, empty } = state.selection;
        if (!empty || $from.parent.content.size || $from.index(-1) || $from.node(-1).childCount > 1) return false;
        return !!itemType(state) && outdentAcross(state, view.dispatch);
      },
    };
  },
});
let choiceBox = null;
function showChoice(editor) {
  if (choiceBox) choiceBox.remove();
  const kindNow = () => (SUB_KINDS.find(([t]) => editor.isActive(t)) || SUB_KINDS[0])[0];
  const box = document.createElement('div');
  box.className = 'sublist-choice';
  SUB_KINDS.forEach(([type, mark, label, cmd], i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'slc-opt' + (type === kindNow() ? ' on' : '');
    b.innerHTML = `<span class="slc-mark">${mark}</span><span>${label}</span><kbd>${i + 1}</kbd>`;
    b.onmousedown = e => e.preventDefault();
    b.onclick = () => choose(type, cmd);
    box.append(b);
  });
  document.body.append(box);
  choiceBox = box;
  const c = editor.view.coordsAtPos(editor.state.selection.from);
  box.style.left = Math.max(8, Math.min(c.left, innerWidth - box.offsetWidth - 8)) + 'px';
  box.style.top = (c.bottom + 6 + box.offsetHeight > innerHeight - 8 ? c.top - box.offsetHeight - 6 : c.bottom + 6) + 'px';
  const close = () => { if (choiceBox === box) { box.remove(); choiceBox = null; } editor.off('selectionUpdate', onMove); document.removeEventListener('keydown', onKey, true); };
  function choose(type, cmd) { if (kindNow() !== type) editor.chain().focus()[cmd]().run(); close(); }
  const onKey = e => {
    const n = { 1: 0, 2: 1, 3: 2 }[e.key];
    if (n !== undefined && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); choose(SUB_KINDS[n][0], SUB_KINDS[n][3]); return; }
    if (e.key !== 'Shift') close();
  };
  let moves = 0;
  const onMove = () => { if (++moves > 1) close(); };
  setTimeout(() => { document.addEventListener('keydown', onKey, true); editor.on('selectionUpdate', onMove); }, 0);
  setTimeout(close, 6000);
}
