// Notion-style formatting UI for the editor:
//  - a toolbar that appears over selected text (bold, italic, strike, code, highlight, red, link, "Turn into")
//  - a "/" menu for inserting or converting blocks
import { TextSelection } from '@tiptap/pm/state';
import {
  Bold, Italic, Strikethrough, Code, Highlighter, Link, ChevronDown, Check, Type, Heading1, Heading2,
  Heading3, List, ListOrdered, ListTodo, ListCollapse, TextQuote, SquareCode, Minus, FileText, FileSpreadsheet, Hourglass, Baseline,
  MessageSquarePlus, UserRoundCheck, Orbit, Eraser, Undo2, ArrowRight, Lightbulb, Table2, ImagePlus, ChartBar, CalendarDays, CalendarRange,
} from 'lucide';
import { SPACE, priority } from './space.js';
import { pageHooks } from './subpage.js';
import { insertCalendar } from './calendar.js';
import { commentHooks } from './comments.js';
import { agentLogo } from './callout.js';

export function svg(node, size = 16, stroke = 1.9) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg');
  const a = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': stroke, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' };
  for (const k in a) s.setAttribute(k, a[k]);
  for (const [tag, attrs] of node) {
    const c = document.createElementNS(NS, tag);
    for (const k in attrs) c.setAttribute(k, attrs[k]);
    s.appendChild(c);
  }
  return s;
}

// Block types, used by "Turn into", the "/" menu and the phone "Aa" menu.
export const BLOCKS = [
  { id: 'p', label: 'Text', hint: 'Plain text', icon: Type, keys: 'text paragraph plain' },
  { id: 'h1', label: 'Heading 1', hint: '#', icon: Heading1, keys: 'h1 heading title big' },
  { id: 'h2', label: 'Heading 2', hint: '##', icon: Heading2, keys: 'h2 heading subtitle medium' },
  { id: 'h3', label: 'Heading 3', hint: '###', icon: Heading3, keys: 'h3 heading small' },
  { id: 'ul', label: 'Bulleted list', hint: '-', icon: List, keys: 'bullet list unordered ul' },
  { id: 'arrow', label: 'Arrow list', hint: '->', icon: ArrowRight, keys: 'arrow list next then flow' },
  { id: 'ol', label: 'Numbered list', hint: '1.', icon: ListOrdered, keys: 'numbered list ordered ol' },
  { id: 'todo', label: 'To-do list', hint: '[ ]', icon: ListTodo, keys: 'todo task checkbox check' },
  { id: 'toggle', label: 'Toggle list', hint: 'Dropdown', icon: ListCollapse, keys: 'toggle dropdown collapse details accordion' },
  { id: 'quote', label: 'Quote', hint: '>', icon: TextQuote, keys: 'quote blockquote citation' },
  { id: 'callout', label: 'Callout', hint: 'Box', icon: Lightbulb, keys: 'callout box note tip warning info aside highlight' },
  { id: 'code', label: 'Code', hint: '```', icon: SquareCode, keys: 'code snippet pre' },
  { id: 'image', label: 'Image', hint: 'Upload', icon: ImagePlus, keys: 'image picture photo upload screenshot', insertOnly: true },
  { id: 'csv', label: 'CSV file', hint: 'Upload', icon: FileSpreadsheet, keys: 'csv spreadsheet data file upload excel import table', insertOnly: true },
  { id: 'table', label: 'Table', hint: '3 × 3', icon: Table2, keys: 'table grid rows columns spreadsheet', insertOnly: true },
  { id: 'hr', label: 'Divider', hint: '---', icon: Minus, keys: 'divider line hr separator rule', insertOnly: true },
  { id: 'page', label: 'Page', hint: 'Subpage', icon: FileText, keys: 'page subpage child nested embed doc', insertOnly: true },
  { id: 'calweek', label: 'Week calendar', hint: 'List', icon: CalendarRange, keys: 'calendar calender week list days planner schedule agenda plan date', insertOnly: true },
  { id: 'calmonth', label: 'Month calendar', hint: 'Table', icon: CalendarDays, keys: 'calendar calender month table grid days planner schedule plan date', insertOnly: true },
  { id: 'countdown', label: 'Countdown', hint: 'Days until', icon: Hourglass, keys: 'countdown days until left deadline timer date widget event launch', insertOnly: true },
];

export function currentBlock(editor) {
  if (editor.isActive('codeBlock')) return 'code';
  if (editor.isActive('taskList')) return 'todo';
  if (editor.isActive('orderedList')) return 'ol';
  if (editor.isActive('arrowList')) return 'arrow';
  if (editor.isActive('bulletList')) return 'ul';
  if (editor.isActive('details')) return 'toggle';
  if (editor.isActive('userCallout')) return 'callout';
  if (editor.isActive('blockquote')) return 'quote';
  for (const l of [1, 2, 3]) if (editor.isActive('heading', { level: l })) return 'h' + l;
  return 'p';
}

// Convert the block under the cursor: unwrap lists/quotes/code first, then apply the new type.
export function turnInto(editor, id) {
  if (id === 'hr') { editor.chain().focus().setHorizontalRule().run(); return; }
  if (id === 'calweek' || id === 'calmonth') { insertCalendar(editor, id === 'calmonth' ? 'month' : 'week'); return; }
  if (id === 'countdown') {
    const { $from } = editor.state.selection;
    const empty = $from.parent.isTextblock && $from.parent.content.size === 0 && $from.depth >= 1;
    const block = { type: 'countdown', attrs: { date: '', label: '' } };
    if (empty) editor.chain().focus().insertContentAt({ from: $from.before(), to: $from.after() }, block).run();
    else editor.chain().focus().insertContentAt($from.after(), block).run();
    return;
  }
  if (id === 'image') { editor.chain().focus().pickImage().run(); return; }
  if (id === 'csv') { editor.commands.pickCsv(); return; }
  if (id === 'table') { editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(); return; }
  if (id === 'page') {
    // New child page, embedded here as a block, then opened (like Notion).
    const child = pageHooks.create();
    if (!child) return;
    const sel = editor.state.selection, { $from } = sel;
    const block = { type: 'subpage', attrs: { id: child } };
    const chain = editor.chain().focus();
    if (!(sel instanceof TextSelection)) {
      chain.insertContentAt(sel.to, block).run();  // a block is selected: never replace it, add after it
    } else if ($from.parent.isTextblock && $from.parent.content.size === 0 && $from.depth >= 1) {
      chain.insertContentAt({ from: $from.before(), to: $from.after() }, block).run();  // empty line becomes the link
    } else {
      chain.insertContentAt($from.after(), block).run();  // under the current line, leaving its text alone
    }
    setTimeout(() => pageHooks.open(child, true), 0);
    return;
  }
  const cur = currentBlock(editor);
  if (cur === id) { editor.commands.focus(); return; }
  // Bulleted, numbered and arrow lists share list items: switch the list type in place so nesting stays.
  const SAME_ITEMS = { ul: 'toggleBulletList', ol: 'toggleOrderedList', arrow: 'toggleArrowList' };
  if (SAME_ITEMS[cur] && SAME_ITEMS[id]) { editor.chain().focus()[SAME_ITEMS[id]]().run(); return; }
  let c = editor.chain().focus();
  if (cur === 'ul') c = c.toggleBulletList();
  else if (cur === 'arrow') c = c.toggleArrowList();
  else if (cur === 'ol') c = c.toggleOrderedList();
  else if (cur === 'todo') c = c.toggleTaskList();
  else if (cur === 'quote') c = c.toggleBlockquote();
  else if (cur === 'code') c = c.toggleCodeBlock();
  else if (cur === 'toggle') c = c.unsetDetails();
  else if (cur === 'callout') c = c.lift('userCallout');
  c = c.setParagraph();
  if (id === 'toggle') {
    // The line becomes the toggle's title, with an empty line inside it (open, like Notion).
    c.run();
    const { $from } = editor.state.selection;
    const text = $from.parent.textContent;
    const start = $from.before();
    editor.chain().focus().insertContentAt({ from: start, to: $from.after() }, {
      type: 'details', attrs: { open: true },
      content: [
        { type: 'detailsSummary', content: text ? [{ type: 'text', text }] : [] },
        { type: 'detailsContent', content: [{ type: 'paragraph' }] },
      ],
    }).setTextSelection(start + 2 + text.length).run();
    return;
  }
  switch (id) {
    case 'h1': c = c.setHeading({ level: 1 }); break;
    case 'h2': c = c.setHeading({ level: 2 }); break;
    case 'h3': c = c.setHeading({ level: 3 }); break;
    case 'ul': c = c.toggleBulletList(); break;
    case 'arrow': c = c.toggleArrowList(); break;
    case 'ol': c = c.toggleOrderedList(); break;
    case 'todo': c = c.toggleTaskList(); break;
    case 'toggle': c = c.setDetails(); break;
    case 'quote': c = c.toggleBlockquote(); break;
    case 'callout': c = c.wrapIn('userCallout'); break;
    case 'code': c = c.toggleCodeBlock(); break;
  }
  c.run();
}

// Set by the page: Claude actions on the selection (e.g. draw a chart of it).
export const assistHooks = { chart: editor => {} };

// Change the block type but keep the same text selected, so you can keep working on it.
function turnKeepingSelection(editor, id) {
  const { from, to, empty } = editor.state.selection;
  const maps = [];
  const onTr = ({ transaction }) => maps.push(transaction.mapping);
  editor.on('transaction', onTr);
  try { turnInto(editor, id); } finally { editor.off('transaction', onTr); }
  if (empty || BLOCKS.some(b => b.id === id && b.insertOnly)) return;
  let f = from, t = to;
  maps.forEach(m => { f = m.map(f, 1); t = m.map(t, -1); });
  if (t > f) editor.commands.setTextSelection({ from: f, to: t });
}

const touch = () => matchMedia('(hover: none)').matches;
const keep = e => e.preventDefault(); // keep the editor's selection when pressing a menu button

function blockList(editor, onPick, filter = () => true, withHints = true) {
  const box = document.createElement('div');
  box.className = 'blockmenu';
  const cur = currentBlock(editor);
  const items = BLOCKS.filter(filter);
  items.forEach(b => {
    const it = document.createElement('button');
    it.type = 'button'; it.className = 'bm-item'; it.dataset.id = b.id;
    const ic = document.createElement('span'); ic.className = 'bm-icon'; ic.append(svg(b.icon, 18, 1.6));
    const lab = document.createElement('span'); lab.className = 'bm-label'; lab.textContent = b.label;
    it.append(ic, lab);
    if (withHints) { const h = document.createElement('span'); h.className = 'bm-hint'; h.textContent = b.hint; it.append(h); }
    if (b.id === cur && !b.insertOnly) { const ck = document.createElement('span'); ck.className = 'bm-check'; ck.append(svg(Check, 15)); it.append(ck); }
    it.onmousedown = keep;
    it.onclick = () => onPick(b.id);
    box.append(it);
  });
  return { box, items };
}

function place(el, rect, below) {
  const pad = 8, w = el.offsetWidth, h = el.offsetHeight;
  const vv = window.visualViewport;
  const vx = vv ? vv.offsetLeft : 0, vy = vv ? vv.offsetTop : 0;
  const vw = vv ? vv.width : window.innerWidth, vh = vv ? vv.height : window.innerHeight;
  const left = Math.min(Math.max(vx + pad, rect.left), vx + vw - w - pad);
  let top = below ? rect.bottom + 10 : rect.top - h - 10;
  if (!below && top < vy + pad) top = rect.bottom + 10;
  if (below && top + h > vy + vh - pad) top = Math.max(vy + pad, rect.top - h - 10);
  if (top + h > vy + vh - pad) top = Math.max(vy + pad, vy + vh - h - pad);
  el.style.left = left + 'px'; el.style.top = top + 'px';
}

// Toolbar over selected text.
export function attachSelectionToolbar(editor) {
  const bar = document.createElement('div');
  bar.className = 'fmtbar';
  bar.hidden = true;
  let menu = null;
  const closeMenu = () => { if (menu) { menu.remove(); menu = null; } };

  const turn = document.createElement('button');
  turn.type = 'button'; turn.className = 'fmt-turn';
  const turnLabel = document.createElement('span');
  turn.append(turnLabel, svg(ChevronDown, 14));
  turn.onmousedown = keep;
  turn.onclick = () => {
    if (menu) return closeMenu();
    menu = blockList(editor, id => { closeMenu(); turnKeepingSelection(editor, id); }, b => !b.insertOnly, false).box;
    menu.classList.add('floating');
    document.body.append(menu);
    place(menu, turn.getBoundingClientRect(), true);
  };
  const sep = document.createElement('span'); sep.className = 'fmt-sep';
  bar.append(turn, sep);

  const marks = [
    ['bold', Bold, 'Bold (⌘B)', c => c.toggleBold()],
    ['italic', Italic, 'Italic (⌘I)', c => c.toggleItalic()],
    ['strike', Strikethrough, 'Strikethrough', c => c.toggleStrike()],
    ['code', Code, 'Inline code', c => c.toggleCode()],
    ['highlight', Highlighter, 'Highlight (⌘⇧H)', c => c.toggleHighlight()],
    ['redText', Baseline, 'Red text (⌥⌘R)', c => c.toggleRed()],
    ['greyText', Baseline, 'Grey out (⌥⌘G)', c => c.toggleGrey()],
  ];
  const buttons = {};
  for (const [name, icon, title, run] of marks) {
    const b = document.createElement('button');
    b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); b.append(svg(icon));
    b.onmousedown = keep;
    b.onclick = () => { run(editor.chain().focus()).run(); };
    bar.append(b); buttons[name] = b;
  }
  const link = document.createElement('button');
  link.type = 'button'; link.title = 'Link'; link.setAttribute('aria-label', 'Link'); link.append(svg(Link));
  link.onmousedown = keep;
  link.onclick = () => {
    if (editor.isActive('link')) { editor.chain().focus().extendMarkRange('link').unsetLink().run(); return; }
    const url = window.prompt('Link to:', 'https://');
    if (url && /^https?:\/\/\S+$/i.test(url.trim())) editor.chain().focus().extendMarkRange('link').setLink({ href: url.trim() }).run();
    else editor.commands.focus();
  };
  bar.append(link); buttons.link = link;

  // Space highlights: galaxy, sun, mars, asteroid.
  const space = document.createElement('button');
  space.type = 'button'; space.title = 'Space highlight'; space.setAttribute('aria-label', 'Space highlight'); space.append(svg(Orbit));
  space.onmousedown = keep;
  space.onclick = () => {
    if (menu) { closeMenu(); return; }
    menu = document.createElement('div');
    menu.className = 'blockmenu floating';
    const head = document.createElement('div'); head.className = 'bm-head'; head.textContent = 'Space highlight';
    menu.append(head);
    const item = (label, swatch, run, on) => {
      const it = document.createElement('button');
      it.type = 'button'; it.className = 'bm-item';
      const ic = document.createElement('span'); ic.className = 'bm-icon hl-swatch'; ic.append(swatch);
      const lab = document.createElement('span'); lab.className = 'bm-label'; lab.textContent = label;
      it.append(ic, lab);
      if (on) { const ck = document.createElement('span'); ck.className = 'bm-check'; ck.append(svg(Check, 15)); it.append(ck); }
      it.onmousedown = keep;
      it.onclick = () => { closeMenu(); run(); };
      menu.append(it);
    };
    SPACE.forEach(([kind, label]) => {
      const sw = document.createElement('span'); sw.dataset.hl = kind; sw.textContent = 'Aa';
      item(label, sw, () => editor.chain().focus().toggleSpace(kind).run(), editor.isActive('spaceHighlight', { kind }));
    });
    if (editor.isActive('spaceHighlight')) item('Remove', svg(Eraser, 16), () => editor.chain().focus().unsetSpace().run());
    document.body.append(menu);
    place(menu, space.getBoundingClientRect(), true);
  };
  bar.append(space); buttons.spaceHighlight = space;

  // Comment on the selection, or assign it as a task to an agent.
  const sep2 = document.createElement('span'); sep2.className = 'fmt-sep';
  const comment = document.createElement('button');
  comment.type = 'button'; comment.title = 'Comment (⌥⌘M)'; comment.setAttribute('aria-label', 'Comment'); comment.append(svg(MessageSquarePlus));
  comment.onmousedown = keep;
  comment.onclick = () => { bar.hidden = true; commentHooks.start(editor); };
  const assign = document.createElement('button');
  assign.type = 'button'; assign.className = 'fmt-turn'; assign.title = 'Assign as a task';
  assign.setAttribute('aria-label', 'Assign as a task');
  const assignLabel = document.createElement('span'); assignLabel.textContent = 'Assign';
  assign.append(svg(UserRoundCheck, 15), assignLabel);
  assign.onmousedown = keep;
  assign.onclick = () => {
    if (menu) { closeMenu(); return; }
    menu = document.createElement('div');
    menu.className = 'blockmenu floating';
    const head = document.createElement('div'); head.className = 'bm-head'; head.textContent = 'Assign to';
    menu.append(head);
    [['claude', 'Claude'], ['quack', 'Quack'], ['instinct', 'Instinct'], ['grok', 'Grok']].forEach(([who, name]) => {
      const it = document.createElement('button');
      it.type = 'button'; it.className = 'bm-item';
      const ic = document.createElement('span'); ic.className = 'bm-icon'; ic.innerHTML = agentLogo(who);
      const lab = document.createElement('span'); lab.className = 'bm-label'; lab.textContent = name;
      it.append(ic, lab);
      it.onmousedown = keep;
      it.onclick = () => { closeMenu(); bar.hidden = true; commentHooks.start(editor, who); };
      menu.append(it);
    });
    document.body.append(menu);
    place(menu, assign.getBoundingClientRect(), true);
  };
  const chartBtn = document.createElement('button');
  chartBtn.type = 'button'; chartBtn.title = 'Make a chart of this (Claude)'; chartBtn.setAttribute('aria-label', 'Make a chart of this');
  chartBtn.append(svg(ChartBar));
  chartBtn.onmousedown = keep;
  chartBtn.onclick = () => { bar.hidden = true; assistHooks.chart(editor); };
  bar.append(sep2, comment, assign, chartBtn);
  document.body.append(bar);

  let hideTimer = null;
  const update = () => {
    const { state, view } = editor;
    const sel = state.selection;
    const show = editor.isFocused && sel instanceof TextSelection && !sel.empty && !editor.isActive('codeBlock') &&
      state.doc.textBetween(sel.from, sel.to).trim().length > 0;
    if (!show) { if (!menu) bar.hidden = true; return; }
    clearTimeout(hideTimer);
    turnLabel.textContent = (BLOCKS.find(b => b.id === currentBlock(editor)) || BLOCKS[0]).label;
    for (const k in buttons) buttons[k].classList.toggle('on', editor.isActive(k));
    bar.hidden = false;
    const a = view.coordsAtPos(sel.from), b = view.coordsAtPos(sel.to);
    const rect = { left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) };
    // Phones show their own copy/paste bubble above a selection, so go below it there.
    place(bar, rect, touch());
  };
  const onBlur = () => { hideTimer = setTimeout(() => { if (!editor.isFocused) { bar.hidden = true; closeMenu(); } }, 150); };
  const onScroll = () => { if (!bar.hidden) update(); closeMenu(); };
  editor.on('selectionUpdate', update);
  editor.on('transaction', update);
  editor.on('focus', update);
  editor.on('blur', onBlur);
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', onScroll);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', onScroll);
    window.visualViewport.addEventListener('scroll', onScroll);
  }
  editor.on('destroy', () => {
    bar.remove(); closeMenu();
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', onScroll);
    if (window.visualViewport) {
      window.visualViewport.removeEventListener('resize', onScroll);
      window.visualViewport.removeEventListener('scroll', onScroll);
    }
  });
}

// Keyboard accessory bar for iPhone / touch screens: hugs the top of the iOS keyboard while editing.
export function attachTouchToolbar(editor) {
  const isPhone = () => window.matchMedia('(max-width: 700px)').matches;
  const wrap = document.createElement('div');
  wrap.className = 'kbbar';
  wrap.hidden = true;
  const scroll = document.createElement('div');
  scroll.className = 'kbbar-scroll';
  let menu = null;
  const closeMenu = () => { if (menu) { menu.remove(); menu = null; } };

  const btn = (icon, label, run, extraCls) => {
    const b = document.createElement('button');
    b.type = 'button';
    if (extraCls) b.className = extraCls;
    b.setAttribute('aria-label', label);
    b.append(typeof icon === 'string' ? document.createTextNode(icon) : svg(icon, 17));
    b.onmousedown = keep;
    b.onclick = () => run(b);
    return b;
  };

  const buttons = {};
  const addMark = (name, icon, label, run, cls) => {
    const b = btn(icon, label, () => { closeMenu(); run(editor.chain().focus()).run(); }, cls);
    scroll.append(b);
    buttons[name] = b;
  };

  const blocks = btn(Type, 'Block type', b => {
    if (menu) return closeMenu();
    menu = blockList(editor, id => { closeMenu(); turnKeepingSelection(editor, id); }, () => true, false).box;
    menu.classList.add('floating');
    document.body.append(menu);
    place(menu, b.getBoundingClientRect(), false);
  });
  scroll.append(blocks);

  addMark('bold', Bold, 'Bold', c => c.toggleBold());
  addMark('italic', Italic, 'Italic', c => c.toggleItalic());
  addMark('highlight', Highlighter, 'Highlight', c => c.toggleHighlight());
  addMark('redText', Baseline, 'Red text', c => c.toggleRed(), 'kb-red');
  addMark('greyText', Baseline, 'Grey out', c => c.toggleGrey(), 'kb-grey');

  const spaceBtn = btn(Orbit, 'Space highlight', b => {
    if (menu) return closeMenu();
    menu = document.createElement('div');
    menu.className = 'blockmenu floating';
    const head = document.createElement('div'); head.className = 'bm-head'; head.textContent = 'Space highlight';
    menu.append(head);
    const item = (label, swatch, run, on) => {
      const it = document.createElement('button');
      it.type = 'button'; it.className = 'bm-item';
      const ic = document.createElement('span'); ic.className = 'bm-icon hl-swatch'; ic.append(swatch);
      const lab = document.createElement('span'); lab.className = 'bm-label'; lab.textContent = label;
      it.append(ic, lab);
      if (on) { const ck = document.createElement('span'); ck.className = 'bm-check'; ck.append(svg(Check, 15)); it.append(ck); }
      it.onmousedown = keep;
      it.onclick = () => { closeMenu(); run(); };
      menu.append(it);
    };
    SPACE.forEach(([kind, label]) => {
      const sw = document.createElement('span'); sw.dataset.hl = kind; sw.textContent = 'Aa';
      item(label, sw, () => editor.chain().focus().toggleSpace(kind).run(), editor.isActive('spaceHighlight', { kind }));
    });
    if (editor.isActive('spaceHighlight')) item('Remove', svg(Eraser, 16), () => editor.chain().focus().unsetSpace().run());
    document.body.append(menu);
    place(menu, b.getBoundingClientRect(), false);
  });
  scroll.append(spaceBtn);
  buttons.spaceHighlight = spaceBtn;

  addMark('taskList', ListTodo, 'To-do list', c => c.toggleTaskList());

  const commentBtn = btn(MessageSquarePlus, 'Comment', () => {
    closeMenu();
    const sel = editor.state.selection;
    if (sel.empty) {
      // Select current line/paragraph if nothing selected so tapping Comment still works cleanly.
      const { $from } = sel;
      if ($from.parent.textContent.trim()) {
        editor.commands.setTextSelection({ from: $from.start(), to: $from.end() });
      }
    }
    if (!editor.state.selection.empty) commentHooks.start(editor);
  });
  scroll.append(commentBtn);

  const assignBtn = btn(UserRoundCheck, 'Assign task', b => {
    if (menu) return closeMenu();
    const sel = editor.state.selection;
    if (sel.empty) {
      const { $from } = sel;
      if ($from.parent.textContent.trim()) {
        editor.commands.setTextSelection({ from: $from.start(), to: $from.end() });
      }
    }
    if (editor.state.selection.empty) return;
    menu = document.createElement('div');
    menu.className = 'blockmenu floating';
    const head = document.createElement('div'); head.className = 'bm-head'; head.textContent = 'Assign to';
    menu.append(head);
    [['claude', 'Claude'], ['quack', 'Quack'], ['instinct', 'Instinct'], ['grok', 'Grok']].forEach(([who, name]) => {
      const it = document.createElement('button');
      it.type = 'button'; it.className = 'bm-item';
      const ic = document.createElement('span'); ic.className = 'bm-icon'; ic.innerHTML = agentLogo(who);
      const lab = document.createElement('span'); lab.className = 'bm-label'; lab.textContent = name;
      it.append(ic, lab);
      it.onmousedown = keep;
      it.onclick = () => { closeMenu(); commentHooks.start(editor, who); };
      menu.append(it);
    });
    document.body.append(menu);
    place(menu, b.getBoundingClientRect(), false);
  });
  scroll.append(assignBtn);

  const chartBtn = btn(ChartBar, 'Make a chart of this', () => { closeMenu(); if (editor.state.selection.empty) return; assistHooks.chart(editor); });
  scroll.append(chartBtn);
  const undoBtn = btn(Undo2, 'Undo', () => { closeMenu(); editor.chain().focus().undo().run(); });
  scroll.append(undoBtn);
  // Phones show about seven buttons before the bar scrolls: keep Comment and Assign up front.
  scroll.insertBefore(commentBtn, buttons.highlight);
  scroll.insertBefore(assignBtn, buttons.highlight);

  const done = btn('Done', 'Dismiss keyboard', () => { closeMenu(); editor.commands.blur(); }, 'kb-done');
  wrap.append(scroll, done);
  document.body.append(wrap);

  let blurTimer = null;
  // iOS gets "bottom: 0" wrong while the keyboard is open (it can land behind the keyboard), so place the
  // bar from the top: at the bottom edge of the visible area, which is the top of the keyboard.
  const position = () => {
    const vv = window.visualViewport;
    if (!vv) { wrap.style.top = ''; wrap.style.bottom = '0px'; return; }
    wrap.style.bottom = 'auto';
    wrap.style.top = Math.round(vv.offsetTop + vv.height - wrap.offsetHeight) + 'px';
  };
  // The keyboard slides in over ~0.4s and iOS doesn't always report the end: keep placing the bar until it settles.
  let settleUntil = 0;
  const settle = () => {
    const first = Date.now() > settleUntil;
    settleUntil = Date.now() + 900;
    if (!first) return;
    const step = () => { if (wrap.hidden) return; position(); if (Date.now() < settleUntil) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  };
  let wasHidden = true;
  const sync = () => {
    const show = isPhone() && editor.isFocused && !priority.active;
    if (!show) { if (!menu) { wrap.hidden = true; wasHidden = true; } return; }
    clearTimeout(blurTimer);
    for (const k in buttons) buttons[k].classList.toggle('on', editor.isActive(k));
    wrap.hidden = false;
    position();
    if (wasHidden) { wasHidden = false; settle(); }
  };
  const onViewport = () => {
    sync();
    settle();
    // The page shrank to the visible area: bring the caret back into view above the bar.
    if (!wrap.hidden) requestAnimationFrame(() => editor.view.dispatch(editor.state.tr.scrollIntoView()));
  };
  const onBlur = () => { blurTimer = setTimeout(() => { if (!editor.isFocused) { wrap.hidden = true; closeMenu(); } }, 180); };
  editor.on('focus', sync);
  editor.on('selectionUpdate', sync);
  editor.on('transaction', sync);
  editor.on('blur', onBlur);
  window.addEventListener('resize', sync);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', onViewport);
    window.visualViewport.addEventListener('scroll', position);
  }
  editor.on('destroy', () => {
    wrap.remove(); closeMenu();
    window.removeEventListener('resize', sync);
    if (window.visualViewport) {
      window.visualViewport.removeEventListener('resize', onViewport);
      window.visualViewport.removeEventListener('scroll', position);
    }
  });
}

// "/" menu: type / at the start of a line or after a space, then pick a block.
export function slashMenu(editor) {
  let box = null, items = [], index = 0, range = null, dismissedAt = -1;
  const close = () => { if (box) { box.remove(); box = null; } range = null; };
  const highlight = () => {
    if (!box) return;
    [...box.querySelectorAll('.bm-item')].forEach((el, i) => el.classList.toggle('active', i === index));
    const act = box.querySelector('.bm-item.active');
    if (act) act.scrollIntoView({ block: 'nearest' });
  };
  const choose = id => {
    const r = range; close();
    if (!r) return;
    editor.chain().focus().deleteRange(r).run();
    turnInto(editor, id);
  };
  const check = () => {
    const { state, view } = editor;
    const sel = state.selection;
    if (!editor.isFocused || !sel.empty || editor.isActive('codeBlock')) return close();
    const $from = sel.$from;
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼');
    const m = /(?:^|\s)\/([a-z0-9 ]{0,24})$/i.exec(before);
    if (!m) { dismissedAt = -1; return close(); }
    const query = m[1].toLowerCase().trim();
    const from = $from.pos - m[1].length - 1;
    if (from === dismissedAt) return close();
    const filtered = BLOCKS.filter(b => !query || b.label.toLowerCase().includes(query) || b.keys.includes(query));
    if (!filtered.length || m[1].endsWith('  ')) return close();
    const changed = !box || !range || range.from !== from || items.map(b => b.id).join() !== filtered.map(b => b.id).join();
    range = { from, to: $from.pos };
    if (!changed) return;
    if (box) box.remove();
    items = filtered; index = 0;
    box = blockList(editor, choose, b => filtered.includes(b)).box;
    box.classList.add('floating', 'slash');
    const head = document.createElement('div'); head.className = 'bm-head'; head.textContent = query ? 'Blocks' : 'Basic blocks';
    box.prepend(head);
    document.body.append(box);
    const c = view.coordsAtPos(from);
    place(box, { left: c.left, top: c.top, bottom: c.bottom }, true);
    highlight();
  };
  editor.on('transaction', check);
  editor.on('blur', () => setTimeout(() => { if (!editor.isFocused) close(); }, 150));
  editor.on('destroy', close);
  // Keyboard control while the menu is open (called from the editor's handleKeyDown).
  return function onKey(e) {
    if (!box) return false;
    if (e.key === 'ArrowDown') { index = (index + 1) % items.length; highlight(); return true; }
    if (e.key === 'ArrowUp') { index = (index - 1 + items.length) % items.length; highlight(); return true; }
    if (e.key === 'Enter' || e.key === 'Tab') { choose(items[index].id); return true; }
    if (e.key === 'Escape') { dismissedAt = range ? range.from : -1; close(); return true; }
    return false;
  };
}
