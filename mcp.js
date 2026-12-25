// MCP server for the notes app, so Claude (web, desktop, phone, Claude Code) can work with your notes.
// Mounted at /mcp/<MCP_TOKEN> (for Claude's "custom connector" screen, which can't send headers)
// and at /mcp with "Authorization: Bearer <MCP_TOKEN>" (for Claude Code).
// Every change goes through the same save path as the app, so it syncs and shows up in History.
const crypto = require('crypto');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { isInitializeRequest } = require('@modelcontextprotocol/sdk/types.js');
const { z } = require('zod');
const { parseCsv, csvCell } = require('./csvparse');
const versions = require('./versions');
const dashboards = require('./dashboards');

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const byCreated = (a, b) => (a.created || 0) - (b.created || 0);

class UserError extends Error {}

// ---------- what agents may write ----------
// Additions to an existing note must read in under 30 seconds; a new page may run longer but stays brief.
const ADD_LIMIT = 100, PAGE_LIMIT = 400;
const BRIEF_LIMIT = 900;  // daily briefs (tag "brief") cover a whole day, so they may run longer
const FACT_LIMIT = 40;    // one remembered fact

// ---------- memory: one page of lasting facts about the user, which agents read before tasks ----------
// It's an ordinary page (tagged #memory) the user can edit; agents add one bullet per fact with remember.
const MEMORY_TITLE = 'Memory';
const MEMORY_INTRO = 'What agents have learned about you. They read this before every task. Edit or delete any line.';
const isMemory = n => n.type === 'note' && (Array.isArray(n.tags) && n.tags.includes('memory'));
function memoryPage(nodes) {
  const notes = Object.values(nodes).filter(n => n.type === 'note');
  return notes.filter(isMemory).sort(byCreated)[0] || notes.find(n => n.name.trim().toLowerCase() === 'memory') || null;
}
// The user's time zone: Settings ▸ Daily in the app, else USER_TZ, else New York.
function userTz(nodes) {
  for (const z of [(((nodes.settings || {}).prefs) || {}).timezone, process.env.USER_TZ, 'America/New_York']) {
    try { if (z) { new Intl.DateTimeFormat('en-US', { timeZone: z }); return z; } } catch (e) {}
  }
  return 'UTC';
}
const factKey = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function wordCount(md) {
  return String(md || '')
    .replace(/<div data-type="[^"]+"[\s\S]*?<\/div>/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^:::.*$/gm, ' ')
    .split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length;
}
function checkLength(md, limit, what) {
  const n = wordCount(md);
  if (n <= limit) return;
  throw new UserError(limit === ADD_LIMIT
    ? `That's ${n} words. Anything you add to a note must be readable in under 30 seconds (${ADD_LIMIT} words max). Keep only what matters, as short bullets, and try again.`
    : `That's ${n} words. A new page can be up to ${limit} words, written briefly and precisely: a one-line summary first, then short sections or bullets. Tighten it and try again.`);
}

// Which agent is connected, from the name its MCP client gives (or its user agent).
function agentKey(clientName, userAgent) {
  const s = `${clientName || ''} ${userAgent || ''}`.toLowerCase();
  if (s.includes('quack')) return 'quack';        // our own agent (quack.js), runs on OpenAI
  if (s.includes('instinct')) return 'instinct';  // checked first: it may run on Claude
  if (s.includes('grok') || s.includes('xai')) return 'grok';
  if (s.includes('claude') || s.includes('anthropic')) return 'claude';
  if (s.includes('chatgpt') || s.includes('openai')) return 'chatgpt';
  if (s.includes('gemini')) return 'gemini';
  return 'agent';
}
const AGENT_NAMES = { claude: 'Claude', quack: 'Quack', instinct: 'Instinct', grok: 'Grok', chatgpt: 'ChatGPT', gemini: 'Gemini', agent: 'An AI agent', you: 'You' };

// Agent text added to an existing note goes in a callout: ::: agent <who> <time> … :::
const CALLOUT_LINE = /^:::(?:\s*agent\b.*)?\s*$/gm;
const stripCallouts = md => String(md || '').replace(CALLOUT_LINE, '').replace(/\n{3,}/g, '\n\n').trim();
// A new page may use the plain callout box (::: callout 💸 … :::): keep complete ones, strip every other fence.
function keepUserCallouts(md) {
  return String(md || '').split(/^(::: callout[^\S\n]+\S{1,8}[^\S\n]*\n(?:(?!:::).*\n)+:::[^\S\n]*)$/m)
    .map((part, i) => (i % 2 ? part.trim() : stripCallouts(part))).filter(Boolean).join('\n\n');
}
const callout = (agent, md) => `::: agent ${agent} ${new Date().toISOString()}\n${stripCallouts(md)}\n:::`;

// ---------- dates ----------
// A page can cover days on the user's calendar: note.dates = { start, end } as YYYY-MM-DD, both included.
const isDay = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const hasDates = n => n && n.dates && isDay(n.dates.start) && isDay(n.dates.end) && n.dates.start <= n.dates.end;
const dayMs = s => Date.parse(s + 'T00:00:00Z');
function dateRange(start, end) {
  if (!isDay(start)) throw new UserError(`"${start}" isn't a date. Use YYYY-MM-DD, e.g. 2026-12-14.`);
  end = end || start;
  if (!isDay(end)) throw new UserError(`"${end}" isn't a date. Use YYYY-MM-DD, e.g. 2026-12-18.`);
  if (end < start) throw new UserError('end_date is before start_date.');
  if ((dayMs(end) - dayMs(start)) / 86400000 > 366) throw new UserError('A page can cover at most a year.');
  return { start, end };
}
const datesLabel = d => (d.start === d.end ? d.start : `${d.start} to ${d.end}`);
const dateFields = {
  start_date: z.string().optional().describe('First day the page is for, YYYY-MM-DD (the user\'s calendar day)'),
  end_date: z.string().optional().describe('Last day, YYYY-MM-DD, included. Omit for a single day'),
};

// ---------- reading the notes tree ----------
function pathOf(nodes, n) {
  const parts = [];
  let p = n.parent && nodes[n.parent];
  while (p) { parts.unshift(p.name); p = p.parent && nodes[p.parent]; }
  return parts.length ? parts.join(' / ') : 'Unsorted';
}

// Product-card blocks are HTML in storage; show them to Claude as a plain list.
function readable(body, nodes = {}) {
  return stripComments(body)
    .replace(/<span data-mention="([a-z]+)"(?: data-task="[^"]*")?><\/span>/g, (_, a) => '@' + (AGENT_NAMES[a] || a))
    .replace(/<div data-type="csv" data-id="([^"]*)" data-name="([^"]*)"><\/div>/g, (_, id, name) => `[CSV file: ${name.replace(/&quot;/g, '"').replace(/&amp;/g, '&')} (id ${id}); see its rows with read_csv]`)
    .replace(/<div data-type="subpage" data-id="([^"]*)"><\/div>/g, (_, id) =>
      nodes[id] ? `[Subpage: ${nodes[id].name} (id ${id})]` : '[Subpage: deleted]')
    .replace(/^::: agent (\S+)(?: (\S+))?\s*$/gm, (_, a, at) => `[Added by ${AGENT_NAMES[a] || a}${at ? ' on ' + at.slice(0, 10) : ''}]`)
    .replace(/^:::\s*$/gm, '[/end of addition]')
    .replace(/<div data-type="product-list">([\s\S]*?)<\/div>/g, (_, inner) => {
    const cards = [...inner.matchAll(/<a data-type="product"([^>]*)><\/a>/g)].map(m => {
      const attr = k => ((m[1].match(new RegExp(`${k}="([^"]*)"`)) || [])[1] || '')
        .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
      const title = attr('data-title') || attr('href');
      const extra = [attr('data-price'), attr('data-site')].filter(Boolean).join(', ');
      return `- [${title}](${attr('href')})${extra ? ` (${extra})` : ''}`;
    });
    return `Product links:\n${cards.join('\n')}`;
  });
}

function outline(nodes) {
  const all = Object.values(nodes);
  const kids = (pid, type) => all.filter(n => n.parent === pid && n.type === type).sort(byCreated);
  const lines = [];
  const notes = (pid, indent) => kids(pid, 'note').forEach(n => {
    lines.push(`${indent}- ${n.name}  (note id: ${n.id}${hasDates(n) ? `, dates: ${datesLabel(n.dates)}` : ''})`);
    notes(n.id, indent + '  ');  // subpages
  });
  for (const s of kids(null, 'section')) {
    lines.push(`## ${s.name}`);
    for (const f of kids(s.id, 'folder')) { lines.push(`- 📁 ${f.name}`); notes(f.id, '  '); }
    notes(s.id, '');
    lines.push('');
  }
  const looseFolders = kids(null, 'folder'), looseNotes = kids(null, 'note');
  if (looseFolders.length || looseNotes.length) {
    lines.push('## Unsorted');
    for (const f of looseFolders) { lines.push(`- 📁 ${f.name}`); notes(f.id, '  '); }
    notes(null, '');
  }
  return lines.join('\n').trim() || 'There are no notes yet.';
}

// Links copied from the app: …/#page=<id> or …/#thread=<id>.
const linkId = (ref, kind) => { const m = String(ref || '').match(new RegExp(`[#&?/]${kind}=([\\w-]+)`)); return m ? m[1] : null; };
function findNote(nodes, ref) {
  const notes = Object.values(nodes).filter(n => n.type === 'note');
  const thread = linkId(ref, 'thread');
  if (thread) { const host = notes.find(n => (n.comments || []).some(c => c.id === thread)); if (host) return host; }
  const r = linkId(ref, 'page') || String(ref || '').trim();
  if (nodes[r] && nodes[r].type === 'note') return nodes[r];
  const lower = r.toLowerCase();
  const exact = notes.filter(n => n.name.toLowerCase() === lower);
  if (exact.length === 1) return exact[0];
  const partial = exact.length ? exact : notes.filter(n => n.name.toLowerCase().includes(lower));
  if (partial.length === 1) return partial[0];
  if (!partial.length) throw new UserError(`No note matches "${r}". Use list_notes or search_notes to find it.`);
  throw new UserError(`Several notes match "${r}": ${partial.map(n => `"${n.name}" (id ${n.id}, in ${pathOf(nodes, n)})`).join('; ')}. Use the note id.`);
}

// "Unsorted", a section name, a folder name, or "Section / Folder". Returns the parent id (null = Unsorted).
function findPlace(nodes, ref, { foldersOnly = false } = {}) {
  const r = String(ref || '').trim();
  if (!r || /^unsorted$/i.test(r)) return null;
  if (nodes[r] && (nodes[r].type === 'folder' || (!foldersOnly && nodes[r].type === 'section'))) return r;
  const places = Object.values(nodes).filter(n => n.type === 'folder' || (!foldersOnly && n.type === 'section'));
  const label = n => (n.type === 'folder' && n.parent && nodes[n.parent] ? `${nodes[n.parent].name} / ${n.name}` : n.name);
  const norm = s => s.toLowerCase().replace(/\s*\/\s*/g, ' / ');
  const want = norm(r);
  let hits = places.filter(n => norm(label(n)) === want);
  if (!hits.length) hits = places.filter(n => n.name.toLowerCase() === want);
  if (hits.length === 1) return hits[0].id;
  const options = places.map(n => `"${label(n)}"`).join(', ') || 'none yet';
  if (!hits.length) throw new UserError(`No folder or section called "${r}". Places: ${options}, or "Unsorted". Use create_folder to make one.`);
  throw new UserError(`"${r}" is ambiguous: ${hits.map(n => `"${label(n)}"`).join(', ')}. Use "Section / Folder".`);
}

// ---------- comments and tasks ----------
// note.comments = [{ id, quote, by, text, at, replies: [{ id, by, text, at, status? }], resolved, resolvedBy, resolvedAt,
//   assignee, status, notes, notesAt }]. Commented text is wrapped in <span data-comment="ID">…</span> in the body.
const STATUS = { todo: 'To do', doing: 'In progress', blocked: 'Blocked', done: 'Done' };
const ASSIGNEES = ['claude', 'quack', 'instinct', 'grok'];
const isTaskC = c => !!c.assignee;
const isOpenC = c => (isTaskC(c) ? c.status !== 'done' : !c.resolved);
const stamp = t => (t ? new Date(t).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '');
const nameOf = by => AGENT_NAMES[by] || by;
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Remove one comment's wrapper span(s), keeping the text (and any other markup inside).
function unwrapComment(body, id) {
  body = String(body || '');
  const open = new RegExp(`<span\\b[^>]*\\bdata-comment="${escRe(id)}"[^>]*>`);
  for (let m = open.exec(body); m; m = open.exec(body)) {
    const tags = /<span\b[^>]*>|<\/span>/g;
    tags.lastIndex = m.index + m[0].length;
    let depth = 1, t, end = -1;
    while ((t = tags.exec(body))) { if (t[0] === '</span>') { if (--depth === 0) { end = t.index; break; } } else depth++; }
    body = end < 0 ? body.slice(0, m.index) + body.slice(m.index + m[0].length)
      : body.slice(0, m.index) + body.slice(m.index + m[0].length, end) + body.slice(end + 7);
  }
  return body;
}
function stripComments(body) {
  let out = String(body || '');
  for (const id of new Set([...out.matchAll(/data-comment="([^"]+)"/g)].map(m => m[1]))) out = unwrapComment(out, id);
  return out;
}
// Wrap the first plain-text occurrence of `quote` (on one line, not inside a tag). Returns the new body or null.
function wrapQuote(body, id, quote, assignee) {
  if (!quote || /\n/.test(quote)) return null;
  for (let i = body.indexOf(quote); i !== -1; i = body.indexOf(quote, i + 1)) {
    const before = body.slice(0, i);
    if (before.lastIndexOf('<') > before.lastIndexOf('>')) continue;
    const open = `<span data-comment="${id}"${assignee ? ` data-assignee="${assignee}"` : ''}>`;
    return before + open + quote + '</span>' + body.slice(i + quote.length);
  }
  return null;
}
// After a note's text was replaced, put open threads back on their quotes where they still appear.
function reanchor(n) {
  for (const c of n.comments || []) {
    if (!isOpenC(c) || String(n.body).includes(`data-comment="${c.id}"`)) continue;
    const w = wrapQuote(String(n.body || ''), c.id, c.quote, c.assignee);
    if (w) n.body = w;
  }
}
function findThread(nodes, id) {
  id = linkId(id, 'thread') || id;
  for (const n of Object.values(nodes)) {
    if (n.type !== 'note') continue;
    const c = (n.comments || []).find(x => x.id === String(id || '').trim());
    if (c) return { n, c };
  }
  throw new UserError(`No comment or task with id "${id}". Use list_comments or list_tasks to find it.`);
}
// Page tags: node.tags = ['work', 'linkedin'].
const cleanTag = t => String(t || '').toLowerCase().replace(/^#+/, '').trim().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 24);
const tagLabel = (n, prefix) => (Array.isArray(n.tags) && n.tags.length ? prefix + n.tags.map(t => '#' + t).join(' ') : '');
// Open tasks with no status change, update or notes for 7+ days show as "too late" on the boards.
function staleDays(c) {
  if (!isTaskC(c) || c.status === 'done') return 0;
  const last = Math.max(c.at || 0, c.notesAt || 0, ...(c.replies || []).map(r => r.at || 0));
  const days = Math.floor((Date.now() - last) / 86400000);
  return days >= 7 ? days : 0;
}
function formatThread(c, n) {
  const head = isTaskC(c)
    ? `- Task for ${nameOf(c.assignee)} [${STATUS[c.status] || 'To do'}] (task id ${c.id})${staleDays(c) ? ` [too late: no move in ${staleDays(c)} days]` : ''}`
    : `- Comment${c.resolved ? ' [resolved]' : ''} (comment id ${c.id})`;
  const lines = [`${head} in "${n.name}" (note id ${n.id})`];
  lines.push(`  On: "${c.quote || 'the whole page'}"${c.quote && !String(n.body).includes(`data-comment="${c.id}"`) && isOpenC(c) ? ' (that text has since changed)' : ''}`);
  lines.push(`  ${nameOf(c.by)} (${stamp(c.at)}): ${c.text || (isTaskC(c) ? '(no extra instructions: the quoted text is the task)' : '')}`);
  if (c.notes) lines.push(`  ${nameOf(c.assignee)}'s notes (${stamp(c.notesAt)}): ${c.notes.replace(/\n/g, '\n    ')}`);
  for (const r of c.replies || []) {
    lines.push(`  ${nameOf(r.by)} (${stamp(r.at)}): ${[r.text, r.status ? `[moved to ${STATUS[r.status]}]` : ''].filter(Boolean).join(' ')}`);
  }
  return lines.join('\n');
}

// ---------- saving ----------
// Runs fn on the notes document inside one transaction, bumps the version (so open apps pick
// the change up) and records note history.
async function mutate(pool, fn) {
  const db = await pool.connect();
  try {
    await db.query('begin');
    const cur = (await db.query('select data, version from store where id = 1 for update')).rows[0];
    const before = cur ? cur.data : { nodes: {} };
    const data = JSON.parse(JSON.stringify(before));
    data.nodes = data.nodes || {};
    const result = fn(data);
    if (cur) await db.query('update store set data = $1, version = version + 1, updated_at = now() where id = 1', [data]);
    else await db.query('insert into store (id, data, version, updated_at) values (1, $1, 1, now())', [data]);
    await versions.snapshot(db, cur && cur.data, data);
    await db.query('commit');
    return result;
  } catch (e) {
    await db.query('rollback').catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}

async function load(pool) {
  const row = (await pool.query('select data from store where id = 1')).rows[0];
  return (row && row.data && row.data.nodes) || {};
}

// ---------- the MCP server ----------
const text = s => ({ content: [{ type: 'text', text: s }] });
const wrap = fn => async args => {
  try { return text(await fn(args)); }
  catch (e) {
    if (e instanceof UserError) return { ...text(e.message), isError: true };
    console.error('MCP tool error:', e);
    return { ...text('Something went wrong on the notes server.'), isError: true };
  }
};

function buildServer(pool, whoIsConnected) {
  const server = new McpServer(
    { name: 'notes', version: '1.0.0' },
    { instructions: "The user's personal notes app. Notes live in sections and folders and are written in Markdown. "
      + 'Find notes with list_notes or search_notes before reading or editing. Prefer append_to_note or edit_note '
      + 'over rewrite_note so the rest of a note stays as the user wrote it. Every change is kept in the note\'s history.\n'
      + `Writing rules: anything you add to an existing note must be readable in under 30 seconds (${ADD_LIMIT} words max): `
      + 'lead with the point, use short bullets, no filler or preamble. A new page may be longer '
      + `(${PAGE_LIMIT} words max) but must stay brief and precise: a one-line summary first, then short sections. `
      + 'Your additions are shown to the user marked as yours, so never add notes about yourself.\n'
      + 'Pages can be put on the user\'s calendar for a day or a range of days (a trip, a week, a deadline): '
      + 'use start_date/end_date on create_note, set_note_dates for an existing page, and list_calendar to see what is planned.\n'
      + 'The user comments on text and assigns tasks to agents (Claude, Quack, Instinct, Grok). Use list_tasks to see your tasks, '
      + 'update_task to change status, post updates and keep working notes (set the status to In progress when you start and Done when finished), '
      + 'and set_my_status for the one-line status on your dashboard. Use list_comments, reply_to_comment and resolve_comment for comments, '
      + 'add_comment to leave one, and assign_task to hand work to another agent. Keep comments and updates short. '
      + 'When working on a task, write the result in the page right under the line it is on (edit_note), not on a new page, unless the result is long; then make a subpage and leave a one-line summary under the line.\n'
      + 'When the user pastes a link to their notes (…#thread=… or …#page=…), call open_link with it first.\n'
      + 'Memory: call read_memory before working on a task, for what agents already know about the user. When you learn a lasting fact '
      + '(a preference, a person and their role, an ongoing project, a routine) that is not there yet, save it with remember: one short sentence. '
      + 'Never save secrets or one-off details.\n'
      + 'Dashboards are live boards (Shopping, Money, People, and custom ones) made of items with typed fields. Use list_dashboards to see them '
      + 'and which are due a refresh, read_dashboard for items, add_dashboard_items to add or sync many at once (give each an external_id '
      + 'from its source, e.g. a transaction id, so re-syncing updates instead of duplicating), update_dashboard_item / delete_dashboard_item '
      + 'for single items, and finish_dashboard_refresh when you have brought a dashboard up to date. Money amounts are positive numbers; '
      + 'use type Spent, Income or Balance. Dates are YYYY-MM-DD.\n'
      + 'In note text, <span data-medal="N"></span> at the start of a line is the user\'s priority medal (1 = most important); '
      + '<span data-hl="galaxy|sun|mars|asteroid">, <span data-color="red"> (matters) and <span data-color="grey"> (doesn\'t matter) are highlights the user added. '
      + 'A list written with "+ " is an arrow list (→ instead of bullets). Keep them when editing.' });
  const agent = () => whoIsConnected();

  const readOnly = { readOnlyHint: true, openWorldHint: false };
  const writes = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

  server.registerTool('list_notes', {
    title: 'List notes',
    description: 'Show every section, folder and note (with note ids), as an outline.',
    annotations: readOnly,
  }, wrap(async () => outline(await load(pool))));

  server.registerTool('search_notes', {
    title: 'Search notes',
    description: 'Search note titles and text. Returns matching notes with where they live and a snippet.',
    inputSchema: { query: z.string().min(1).describe('Words to look for'), limit: z.number().int().min(1).max(50).optional() },
    annotations: readOnly,
  }, wrap(async ({ query, limit = 10 }) => {
    const nodes = await load(pool);
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = Object.values(nodes).filter(n => n.type === 'note').map(n => {
      const tags = (Array.isArray(n.tags) ? n.tags : []).map(t => '#' + t).join(' ');
      const body = readable(n.body, nodes), hay = (n.name + '\n' + tags + '\n' + body).toLowerCase();
      if (!words.every(w => hay.includes(w))) return null;
      const score = words.reduce((s, w) => s + (n.name.toLowerCase().includes(w) ? 5 : 0) + hay.split(w).length - 1, 0);
      const i = body.toLowerCase().indexOf(words[0]);
      const snippet = i < 0 ? body.slice(0, 160) : (i > 60 ? '…' : '') + body.slice(Math.max(0, i - 60), i + 120) + '…';
      return { n, score, snippet: snippet.replace(/\s+/g, ' ').trim() };
    }).filter(Boolean).sort((a, b) => b.score - a.score || (b.n.updated || 0) - (a.n.updated || 0)).slice(0, limit);
    if (!hits.length) return `No notes match "${query}".`;
    return hits.map(h => `- ${h.n.name} (id ${h.n.id}, in ${pathOf(nodes, h.n)}${hasDates(h.n) ? `, dates ${datesLabel(h.n.dates)}` : ''}${tagLabel(h.n, ', tags ')})\n  ${h.snippet}`).join('\n');
  }));

  server.registerTool('tag_note', {
    title: 'Tag a note',
    description: 'Add or remove tags on a page (short words like work or linkedin, shown as #work). search_notes finds pages by "#tag".',
    inputSchema: {
      note: z.string().min(1).describe('Note id or title'),
      add: z.array(z.string()).optional().describe('Tags to add'),
      remove: z.array(z.string()).optional().describe('Tags to remove'),
    },
    annotations: writes,
  }, wrap(async ({ note, add = [], remove = [] }) => mutate(pool, data => {
    const n = findNote(data.nodes, note);
    const gone = new Set(remove.map(cleanTag));
    const tags = [...new Set([...(Array.isArray(n.tags) ? n.tags : []), ...add.map(cleanTag)])].filter(t => t && !gone.has(t)).slice(0, 12);
    if (tags.length) n.tags = tags; else delete n.tags;
    n.updated = Date.now();
    return tags.length ? `"${n.name}" is tagged ${tags.map(t => '#' + t).join(' ')}.` : `"${n.name}" has no tags now.`;
  })));

  server.registerTool('pin_note', {
    title: 'Pin a note',
    description: 'Pin a page to the top of the user\'s Home (and ⌘K), or unpin it. Only when the user asks.',
    inputSchema: { note: z.string().min(1).describe('Note id or title'), pinned: z.boolean().optional().describe('false to unpin (default true)') },
    annotations: writes,
  }, wrap(async ({ note, pinned = true }) => mutate(pool, data => {
    const n = findNote(data.nodes, note);
    if (pinned) n.pinned = n.pinned || Date.now(); else delete n.pinned;
    n.updated = Date.now();
    return pinned ? `Pinned "${n.name}" to Home.` : `Unpinned "${n.name}".`;
  })));

  server.registerTool('read_memory', {
    title: 'Read memory',
    description: 'What agents have learned about the user over time (preferences, people, projects, routines), from their Memory page. '
      + 'Read it before starting a task.',
    annotations: readOnly,
  }, wrap(async () => {
    const nodes = await load(pool);
    const n = memoryPage(nodes);
    const text = n ? readable(n.body, nodes).trim() : '';
    return text ? `Memory (page id ${n.id}):\n\n${text}` : 'Nothing remembered yet. Use remember to save lasting facts about the user.';
  }));

  server.registerTool('remember', {
    title: 'Remember a fact',
    description: `Save one lasting fact about the user to their Memory page (one short sentence, at most ${FACT_LIMIT} words), e.g. `
      + '"Prefers short answers that lead with the point" or "Boris is the CEO at Linkup". Only things that will still matter in a month: '
      + 'preferences, people and roles, ongoing projects, routines. Never secrets, passwords, card numbers or one-off details. '
      + 'To correct an old fact, pass its exact text as replaces.',
    inputSchema: {
      fact: z.string().min(3).max(400),
      replaces: z.string().optional().describe('Exact text of an existing fact this one replaces'),
    },
    annotations: writes,
  }, wrap(async ({ fact, replaces }) => mutate(pool, data => {
    const clean = fact.replace(/\s+/g, ' ').trim().replace(/^[-*+]\s+/, '');
    if (wordCount(clean) > FACT_LIMIT) throw new UserError(`That's ${wordCount(clean)} words. A fact is one short sentence (${FACT_LIMIT} words max).`);
    const who = agent(), t = Date.now();
    const day = new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    const line = `- ${clean} · ${day} · ${who}`;
    let n = memoryPage(data.nodes);
    if (!n) {
      let parent = null;
      try { parent = findPlace(data.nodes, 'Personal'); } catch (e) {}
      const id = uid();
      n = data.nodes[id] = { id, type: 'note', name: MEMORY_TITLE, parent, body: `${MEMORY_INTRO}\n\n${line}`, created: t, updated: t,
        tags: ['memory'], agent: { name: who, at: new Date(t).toISOString(), action: 'created' } };
      return `Remembered. Made a "${MEMORY_TITLE}" page in ${pathOf(data.nodes, n)} for facts like this.`;
    }
    const lines = String(n.body || '').split('\n');
    if (replaces) {
      const k = factKey(replaces);
      const i = lines.findIndex(l => /^\s*[-*+]\s/.test(l) && factKey(l).includes(k));
      if (i < 0) throw new UserError(`No fact on the Memory page matches "${replaces}". Use read_memory to see them.`);
      lines[i] = line;
    } else {
      const k = factKey(clean);
      if (lines.some(l => factKey(l).includes(k))) return 'Already remembered.';
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
      lines.push(line);
    }
    n.body = lines.join('\n');
    n.updated = t;
    if (!isMemory(n)) n.tags = [...new Set([...(Array.isArray(n.tags) ? n.tags : []), 'memory'])];
    return replaces ? 'Updated that fact.' : 'Remembered.';
  })));

  server.registerTool('get_intentions', {
    title: 'Read daily intentions',
    description: "The user's daily intention (one line set each morning in the app) for today and recent days, and whether they did it (yes / partly / no). Use it in briefs and check-ins.",
    inputSchema: { days: z.number().int().min(1).max(60).optional().describe('How many recent days (default 7)') },
    annotations: readOnly,
  }, wrap(async ({ days = 7 }) => {
    const nodes = await load(pool);
    const all = (nodes.intentions && nodes.intentions.days) || {};
    const keys = Object.keys(all).sort().reverse().slice(0, days);
    if (!keys.length) return 'No intentions set yet.';
    const status = d => (d.done ? ` (${d.done === 'yes' ? 'did it' : d.done === 'partly' ? 'partly' : 'not done'})` : '');
    return keys.map(k => {
      const d = all[k];
      const r = d.reflection && d.reflection.summary ? `\n  Evening reflection: ${d.reflection.summary}` + (d.reflection.carry && d.reflection.carry.length ? `\n  Carry forward: ${d.reflection.carry.join('; ')}` : '') : '';
      if (!Array.isArray(d.items) || !d.items.length) return `- ${k}: "${d.text}"${status(d)}${r}`;
      const groups = [...new Set(d.items.map(i => i.group || ''))];
      return `- ${k}${status(d)}:\n` + groups.map(g => (g ? `  ${g}:\n` : '') + d.items.filter(i => (i.group || '') === g).map(i => `${g ? '    ' : '  '}- [${i.done ? 'x' : ' '}] ${i.text}`).join('\n')).join('\n') + r;
    }).join('\n');
  }));

  server.registerTool('set_intention', {
    title: "Set today's intention",
    description: "Set the user's intention for a day (default today) when they ask you to: one line, or items in groups (e.g. Work and Life). Keeps ticks on items that stay the same. It is pinned on their Home page.",
    inputSchema: {
      text: z.string().optional().describe('One-line intention (use this or items)'),
      items: z.array(z.object({ group: z.string().optional(), text: z.string().min(1), done: z.boolean().optional() })).max(30).optional(),
      day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD, default today in the user\'s time zone'),
    },
    annotations: writes,
  }, wrap(async ({ text, items, day }) => mutate(pool, data => {
    if (!text && !(items && items.length)) throw new UserError('Give text or items.');
    const d = day || new Date().toLocaleDateString('en-CA', { timeZone: userTz(data.nodes) });
    const node = data.nodes.intentions || (data.nodes.intentions = { id: 'intentions', type: 'intentions', parent: null, name: 'Daily intentions', days: {}, created: Date.now() });
    const prev = (node.days || {})[d] || {};
    const old = new Map((prev.items || []).map(i => [(i.group || '') + '|' + i.text.toLowerCase(), i.done]));
    const entry = { ...prev, at: Date.now() };
    if (items && items.length) {
      entry.items = items.map(i => ({ id: uid().slice(0, 8), group: (i.group || '').trim().slice(0, 40), text: i.text.trim().slice(0, 200),
        done: !!(i.done || old.get((i.group || '').trim() + '|' + i.text.trim().toLowerCase())) }));
      const groups = [...new Set(entry.items.map(i => i.group))];
      entry.text = groups.map(g => (g ? g + ': ' : '') + entry.items.filter(i => i.group === g).map(i => i.text).join(', ')).join(' · ').slice(0, 280);
    } else { entry.text = text.trim().slice(0, 280); delete entry.items; }
    node.days = { ...(node.days || {}), [d]: entry };
    node.updated = Date.now();
    return `Intention for ${d} set${entry.items ? ` (${entry.items.length} items)` : ''}. It's pinned on Home.`;
  })));

  server.registerTool('read_note', {
    title: 'Read a note',
    description: 'Read one note in full (Markdown). Pass the note id, or its title.',
    inputSchema: { note: z.string().min(1).describe('Note id or title') },
    annotations: readOnly,
  }, wrap(async ({ note }) => {
    const nodes = await load(pool);
    const n = findNote(nodes, note);
    const when = n.updated ? new Date(n.updated).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : 'unknown';
    const subs = Object.values(nodes).filter(c => c.type === 'note' && c.parent === n.id);
    const subList = subs.length ? `\nSubpages: ${subs.map(c => `${c.name} (id ${c.id})`).join(', ')}` : '';
    const dates = hasDates(n) ? ` · on the calendar ${datesLabel(n.dates)}` : '';
    const open = (n.comments || []).filter(isOpenC);
    const threads = open.length ? `\n\n---\nOpen comments and tasks on this page:\n${open.map(c => formatThread(c, n)).join('\n')}` : '';
    return `# ${n.name}\n(id ${n.id} · in ${pathOf(nodes, n)}${dates}${tagLabel(n, ' · tags ')} · last edited ${when})${subList}\n\n${readable(n.body, nodes) || '(empty)'}${threads}`;
  }));

  server.registerTool('read_csv', {
    title: 'Read a CSV file',
    description: 'Read rows of a CSV file kept in a note (read_note shows them as "[CSV file: … (id …)]"). Returns the columns, how many rows there are, '
      + 'and up to 200 rows at a time as CSV. Filter with words that must appear in a row, or page with offset.',
    inputSchema: {
      csv: z.string().min(1).describe('The file id, its name, or the note it is in (id or title)'),
      query: z.string().optional().describe('Only rows containing all these words'),
      offset: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(200).optional().describe('Default 100'),
    },
    annotations: readOnly,
  }, wrap(async ({ csv, query = '', offset = 0, limit = 100 }) => {
    const nodes = await load(pool), ref = csv.trim(), found = [];
    for (const n of Object.values(nodes)) {
      if (n.type !== 'note') continue;
      for (const m of String(n.body || '').matchAll(/<div data-type="csv" data-id="([^"]*)" data-name="([^"]*)">/g)) found.push({ id: m[1], name: m[2].replace(/&quot;/g, '"').replace(/&amp;/g, '&'), note: n });
    }
    let hits = found.filter(f => f.id === ref);
    if (!hits.length) hits = found.filter(f => f.name.toLowerCase() === ref.toLowerCase());
    if (!hits.length) { const n = findNote(nodes, ref); hits = found.filter(f => f.note.id === n.id); }
    const list = l => l.map(f => `"${f.name}" (id ${f.id}, in "${f.note.name}")`).join('; ');
    if (!hits.length) throw new UserError(found.length ? `That note has no CSV file. Files: ${list(found.slice(0, 30))}.` : 'There are no CSV files in the notes yet.');
    if (new Set(hits.map(f => f.id)).size > 1) throw new UserError(`Several files match: ${list(hits)}. Use the id.`);
    const row = (await pool.query('select data from files where id = $1', [hits[0].id])).rows[0];
    if (!row) throw new UserError('That file is gone from the server.');
    const t = parseCsv(row.data.toString('utf8')), words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = words.length ? t.rows.filter(r => { const s = r.join(' ').toLowerCase(); return words.every(w => s.includes(w)); }) : t.rows;
    const out = [];
    let size = 0;
    for (const r of rows.slice(offset, offset + limit)) { const line = r.map(csvCell).join(','); size += line.length; if (size > 60000 && out.length) break; out.push(line); }
    const end = offset + out.length;
    return `${hits[0].name} (id ${hits[0].id}, in "${hits[0].note.name}") · ${t.rows.length} rows, ${t.head.length} columns`
      + (words.length ? ` · ${rows.length} match "${query}"` : '') + `\nRows ${out.length ? offset + 1 : 0}–${end}${end < rows.length ? ` (more: offset ${end})` : ''}\n\n${t.head.map(csvCell).join(',')}\n${out.join('\n')}`;
  }));

  server.registerTool('create_note', {
    title: 'Create a note',
    description: `Create a new page, in a folder or as a subpage inside another page. Content is Markdown (# headings, - lists, - [ ] to-dos, **bold**), at most ${PAGE_LIMIT} words: `
      + 'brief and precise, a one-line summary first, then short sections or bullets. '
      + 'Folder can be a folder name, a section name, "Section / Folder", or "Unsorted" (the default). '
      + 'For one thing that should stand out, use a callout box: a line "::: callout 💸", the text, then a line ":::". '
      + 'The page is shown as written by you. Give start_date (and end_date) to put it on the calendar. '
      + `Give tags to tag it (e.g. ["work"]). A daily brief tagged "brief" may be up to ${BRIEF_LIMIT} words.`,
    inputSchema: {
      title: z.string().min(1).max(200),
      content: z.string().max(100000).default(''),
      folder: z.string().optional().describe('Where to put it; defaults to Unsorted'),
      inside_page: z.string().optional().describe('Make it a subpage of this note (id or title) instead of putting it in a folder'),
      tags: z.array(z.string()).optional().describe('Tags for the page, e.g. ["work"]'),
      ...dateFields,
    },
    annotations: writes,
  }, wrap(async ({ title, content, folder, inside_page, tags, start_date, end_date }) => mutate(pool, data => {
    const tagList = [...new Set((tags || []).map(cleanTag).filter(Boolean))].slice(0, 12);
    checkLength(content, tagList.includes('brief') ? BRIEF_LIMIT : PAGE_LIMIT);
    if (end_date && !start_date) throw new UserError('Give start_date too.');
    const dates = start_date ? dateRange(start_date, end_date) : null;
    const host = inside_page ? findNote(data.nodes, inside_page) : null;
    const parent = host ? host.id : findPlace(data.nodes, folder);
    const t = Date.now(), id = uid();
    if (host) {  // embed a link to the new subpage at the end of the host page
      host.body = (String(host.body || '').replace(/\s+$/, '') + `\n\n<div data-type="subpage" data-id="${id}"></div>`).replace(/^\n+/, '');
      host.updated = t;
      host.collapsed = false;
    }
    data.nodes[id] = { id, type: 'note', name: title.trim(), parent, body: keepUserCallouts(content), created: t, updated: t,
      agent: { name: agent(), at: new Date(t).toISOString(), action: 'created' }, ...(dates ? { dates } : {}), ...(tagList.length ? { tags: tagList } : {}) };
    if (parent && data.nodes[parent]) data.nodes[parent].collapsed = false;
    return `Created "${title.trim()}" in ${pathOf(data.nodes, data.nodes[id])} (id ${id})${dates ? `, on the calendar ${datesLabel(dates)}` : ''}.`;
  })));

  server.registerTool('append_to_note', {
    title: 'Add to a note',
    description: 'Add Markdown to the end of an existing note, leaving everything already there untouched. '
      + `Good for adding list items or to-dos (e.g. "- [ ] oat milk"). At most ${ADD_LIMIT} words, readable in under 30 seconds. `
      + 'It appears in a small callout marked as yours.',
    inputSchema: { note: z.string().min(1).describe('Note id or title'), content: z.string().min(1).max(100000) },
    annotations: writes,
  }, wrap(async ({ note, content }) => mutate(pool, data => {
    checkLength(content, ADD_LIMIT);
    const n = findNote(data.nodes, note);
    const who = agent();
    const body = String(n.body || '').replace(/\s+$/, '');
    const add = stripCallouts(content);
    // If this agent added a callout at the very end in the last 10 minutes, extend it instead of stacking a new one.
    const last = body.match(/\n?::: agent (\S+) (\S+)\n([\s\S]*?)\n:::$/);
    if (last && last[1] === who && Date.now() - Date.parse(last[2]) < 10 * 60 * 1000
        && wordCount(last[3]) + wordCount(add) <= ADD_LIMIT) {
      const inner = last[3].replace(/\s+$/, '');
      const sep = /^\s*([-*+]|\d+\.)\s/.test(add) && /(^|\n)\s*([-*+]|\d+\.)\s[^\n]*$/.test(inner) ? '\n' : '\n\n';
      n.body = body.slice(0, body.length - last[0].length) + (last[0].startsWith('\n') ? '\n' : '')
        + `::: agent ${who} ${last[2]}\n${inner}${sep}${add}\n:::`;
    } else {
      n.body = (body ? body + '\n\n' : '') + callout(who, add);
    }
    n.updated = Date.now();
    return `Added to "${n.name}".`;
  })));

  server.registerTool('edit_note', {
    title: 'Edit part of a note',
    description: 'Replace one exact piece of text in a note with new text (e.g. fix a line, tick "- [ ] x" to "- [x] x"). '
      + `old_text must appear exactly once in the note as read_note shows it. new_text is at most ${ADD_LIMIT} words.`,
    inputSchema: {
      note: z.string().min(1).describe('Note id or title'),
      old_text: z.string().min(1),
      new_text: z.string(),
    },
    annotations: writes,
  }, wrap(async ({ note, old_text, new_text }) => mutate(pool, data => {
    checkLength(new_text, ADD_LIMIT);
    new_text = new_text.replace(CALLOUT_LINE, '');
    const n = findNote(data.nodes, note);
    let body = String(n.body || '');
    let count = body.split(old_text).length - 1;
    // The text may run across commented passages (stored with markers the agent never sees): match without them,
    // then put the comments back where their text still appears.
    let rewrap = false;
    if (count === 0) { const plain = stripComments(body); count = plain.split(old_text).length - 1; if (count) { body = plain; rewrap = true; } }
    if (count === 0) throw new UserError(`That text isn't in "${n.name}". Read the note again and copy the text exactly.`);
    if (count > 1) throw new UserError(`That text appears ${count} times in "${n.name}". Include more of the surrounding text.`);
    n.body = body.replace(old_text, () => new_text);
    if (rewrap) reanchor(n);
    n.updated = Date.now();
    return `Edited "${n.name}".`;
  })));

  server.registerTool('rewrite_note', {
    title: 'Rewrite a note',
    description: "Replace a note's whole text (and optionally its title). Use only when the user wants the note rewritten; "
      + `at most ${PAGE_LIMIT} words, brief and precise. Product cards come back as a plain list of links. `
      + 'The old version stays in the note\'s history, and the note is shown as rewritten by you.',
    inputSchema: {
      note: z.string().min(1).describe('Note id or title'),
      content: z.string().max(100000),
      title: z.string().min(1).max(200).optional(),
    },
    annotations: { ...writes, destructiveHint: true },
  }, wrap(async ({ note, content, title }) => mutate(pool, data => {
    checkLength(content, PAGE_LIMIT);
    const n = findNote(data.nodes, note);
    n.body = stripCallouts(content);
    reanchor(n);
    n.agent = { name: agent(), at: new Date().toISOString(), action: 'rewrote' };
    if (title) n.name = title.trim();
    n.updated = Date.now();
    return `Rewrote "${n.name}". The previous version is in its history.`;
  })));

  server.registerTool('move_note', {
    title: 'Move a note',
    description: 'Move a note to another folder or section ("Section / Folder", a folder name, a section name, or "Unsorted").',
    inputSchema: { note: z.string().min(1).describe('Note id or title'), to: z.string().min(1) },
    annotations: writes,
  }, wrap(async ({ note, to }) => mutate(pool, data => {
    const n = findNote(data.nodes, note);
    n.parent = findPlace(data.nodes, to);
    if (n.parent && data.nodes[n.parent]) data.nodes[n.parent].collapsed = false;
    return `Moved "${n.name}" to ${pathOf(data.nodes, n)}.`;
  })));

  server.registerTool('set_note_dates', {
    title: 'Put a note on the calendar',
    description: 'Set the day or days a page is for (e.g. a trip, a week plan, a deadline), or take it off the calendar with clear: true.',
    inputSchema: {
      note: z.string().min(1).describe('Note id or title'),
      ...dateFields,
      clear: z.boolean().optional().describe('Remove the page from the calendar'),
    },
    annotations: writes,
  }, wrap(async ({ note, start_date, end_date, clear }) => mutate(pool, data => {
    const n = findNote(data.nodes, note);
    if (clear) {
      if (!hasDates(n)) return `"${n.name}" isn't on the calendar.`;
      delete n.dates; n.updated = Date.now();
      return `Took "${n.name}" off the calendar.`;
    }
    if (!start_date) throw new UserError('Give start_date (YYYY-MM-DD), or clear: true.');
    n.dates = dateRange(start_date, end_date);
    n.updated = Date.now();
    return `"${n.name}" is on the calendar ${datesLabel(n.dates)}.`;
  })));

  server.registerTool('list_calendar', {
    title: 'Show the calendar',
    description: 'List pages on the calendar that overlap a range of days (default: the next 30 days from today, UTC). '
      + 'Pass from/to as YYYY-MM-DD for another range.',
    inputSchema: { from: z.string().optional().describe('YYYY-MM-DD'), to: z.string().optional().describe('YYYY-MM-DD, included') },
    annotations: readOnly,
  }, wrap(async ({ from, to }) => {
    const nodes = await load(pool);
    const today = new Date().toISOString().slice(0, 10);
    const start = from || today;
    const end = to || new Date(dayMs(start) + 30 * 86400000).toISOString().slice(0, 10);
    dateRange(start, end);
    const hits = Object.values(nodes).filter(n => n.type === 'note' && hasDates(n) && n.dates.start <= end && n.dates.end >= start)
      .sort((a, b) => a.dates.start.localeCompare(b.dates.start) || a.dates.end.localeCompare(b.dates.end));
    if (!hits.length) return `Nothing on the calendar from ${start} to ${end}.`;
    return `On the calendar from ${start} to ${end}:\n`
      + hits.map(n => `- ${datesLabel(n.dates)}: ${n.name} (id ${n.id}, in ${pathOf(nodes, n)})`).join('\n');
  }));

  server.registerTool('create_folder', {
    title: 'Create a folder',
    description: 'Create a folder inside a section (the section is created too if it does not exist), or in Unsorted.',
    inputSchema: { name: z.string().min(1).max(120), section: z.string().optional().describe('Section name; omit for Unsorted') },
    annotations: writes,
  }, wrap(async ({ name, section }) => mutate(pool, data => {
    const t = Date.now();
    let parent = null;
    if (section && !/^unsorted$/i.test(section.trim())) {
      const s = Object.values(data.nodes).find(n => n.type === 'section' && n.name.toLowerCase() === section.trim().toLowerCase());
      if (s) parent = s.id;
      else { parent = uid(); data.nodes[parent] = { id: parent, type: 'section', name: section.trim(), parent: null, created: t }; }
    }
    const dupe = Object.values(data.nodes).find(n => n.type === 'folder' && n.parent === parent && n.name.toLowerCase() === name.trim().toLowerCase());
    if (dupe) return `There is already a folder called "${dupe.name}" there.`;
    const id = uid();
    data.nodes[id] = { id, type: 'folder', name: name.trim(), parent, created: t + 1 };
    return `Created folder "${name.trim()}" in ${parent ? data.nodes[parent].name : 'Unsorted'}.`;
  })));

  // ----- comments and tasks -----
  const meOrAsk = () => {
    const who = agent();
    if (!ASSIGNEES.includes(who)) throw new UserError(`I can't tell which agent you are (seen as "${who}"). Pass assignee: "claude", "quack", "instinct" or "grok".`);
    return who;
  };

  server.registerTool('open_link', {
    title: 'Open a notes link',
    description: 'Open a link the user copied from their notes app (it ends in #thread=… for a comment or task, or #page=… for a page). '
      + 'Returns the thread with its page for context, or the page itself. Other tools also accept these links in place of ids.',
    inputSchema: { url: z.string().min(1).describe('The link, e.g. https://…/#thread=c123') },
    annotations: readOnly,
  }, wrap(async ({ url }) => {
    const nodes = await load(pool);
    const tid = linkId(url, 'thread'), pid = linkId(url, 'page');
    if (!tid && !pid) throw new UserError('That isn\'t a notes link. It should end in #thread=… or #page=….');
    if (tid) {
      const { n, c } = findThread(nodes, tid);
      const how = isTaskC(c)
        ? `This is a task. Post progress with update_task (task_id "${c.id}"): status todo/doing/blocked/done, a short update, and your working notes.`
        : `This is a comment. Reply with reply_to_comment (comment_id "${c.id}") and close it with resolve_comment when it's handled.`;
      const body = readable(n.body, nodes);
      return `${formatThread(c, n)}\n\n${how}\n\n--- The page it is on: "${n.name}" (note id ${n.id}, in ${pathOf(nodes, n)}) ---\n`
        + (body.length > 6000 ? body.slice(0, 6000) + '\n…(cut; use read_note for the rest)' : body || '(empty)');
    }
    const n = findNote(nodes, pid);
    const open = (n.comments || []).filter(isOpenC);
    return `# ${n.name}\n(id ${n.id} · in ${pathOf(nodes, n)})\n\n${readable(n.body, nodes) || '(empty)'}`
      + (open.length ? `\n\n---\nOpen comments and tasks on this page:\n${open.map(c => formatThread(c, n)).join('\n')}` : '');
  }));

  server.registerTool('list_comments', {
    title: 'List comments',
    description: 'Show comment threads and tasks with their replies. Pass a note to see that page\'s threads, or nothing to see every open thread.',
    inputSchema: { note: z.string().optional().describe('Note id or title'), include_resolved: z.boolean().optional() },
    annotations: readOnly,
  }, wrap(async ({ note, include_resolved }) => {
    const nodes = await load(pool);
    const pages = note ? [findNote(nodes, note)] : Object.values(nodes).filter(n => n.type === 'note');
    const out = [];
    for (const n of pages) for (const c of n.comments || []) if (include_resolved || isOpenC(c)) out.push(formatThread(c, n));
    if (!out.length) return note ? 'No open comments on that page.' : 'No open comments or tasks.';
    return out.slice(0, 60).join('\n');
  }));

  server.registerTool('add_comment', {
    title: 'Comment on a note',
    description: `Leave a comment on a note, optionally attached to an exact piece of its text (quote, copied from read_note, on one line). At most ${ADD_LIMIT} words.`,
    inputSchema: { note: z.string().min(1).describe('Note id or title'), text: z.string().min(1), quote: z.string().max(500).optional() },
    annotations: writes,
  }, wrap(async ({ note, text, quote }) => mutate(pool, data => {
    checkLength(text, ADD_LIMIT);
    const n = findNote(data.nodes, note);
    const id = 'c' + uid().slice(0, 10);
    const c = { id, quote: (quote || '').trim(), by: agent(), text: text.trim(), at: Date.now(), replies: [] };
    let attached = false;
    if (c.quote) { const w = wrapQuote(String(n.body || ''), id, c.quote); if (w) { n.body = w; attached = true; } }
    n.comments = [...(n.comments || []), c];
    n.updated = Date.now();
    return `Commented on "${n.name}" (comment id ${id})${c.quote ? (attached ? ', attached to the quoted text' : '. The quoted text wasn\'t found exactly, so it is a page comment that shows the quote') : ''}.`;
  })));

  server.registerTool('reply_to_comment', {
    title: 'Reply to a comment',
    description: `Reply in a comment thread, or post an update on a task. At most ${ADD_LIMIT} words.`,
    inputSchema: { comment_id: z.string().min(1).describe('Comment or task id'), text: z.string().min(1) },
    annotations: writes,
  }, wrap(async ({ comment_id, text }) => mutate(pool, data => {
    checkLength(text, ADD_LIMIT);
    const { n, c } = findThread(data.nodes, comment_id);
    c.replies = [...(c.replies || []), { id: uid(), by: agent(), text: text.trim(), at: Date.now() }];
    n.updated = Date.now();
    return `Replied on "${n.name}".`;
  })));

  server.registerTool('resolve_comment', {
    title: 'Resolve a comment',
    description: 'Mark a comment thread resolved (or a task done). Pass reopen: true to open it again.',
    inputSchema: { comment_id: z.string().min(1), reopen: z.boolean().optional() },
    annotations: writes,
  }, wrap(async ({ comment_id, reopen }) => mutate(pool, data => {
    const { n, c } = findThread(data.nodes, comment_id);
    const who = agent(), now = Date.now();
    if (isTaskC(c)) {
      const status = reopen ? 'todo' : 'done';
      if (c.status !== status) { c.status = status; c.replies = [...(c.replies || []), { id: uid(), by: who, text: '', at: now, status }]; }
    } else { c.resolved = !reopen; c.resolvedBy = reopen ? undefined : who; c.resolvedAt = reopen ? undefined : now; }
    if (reopen) reanchor(n); else n.body = unwrapComment(n.body, c.id);
    n.updated = now;
    return reopen ? `Reopened it on "${n.name}".` : `Resolved it on "${n.name}".`;
  })));

  server.registerTool('list_tasks', {
    title: 'List tasks',
    description: 'Tasks the user assigned to agents. By default, open tasks assigned to you.',
    inputSchema: {
      assignee: z.enum(['me', 'claude', 'quack', 'instinct', 'grok', 'all']).optional().describe('Whose tasks (default: me)'),
      include_done: z.boolean().optional(),
    },
    annotations: readOnly,
  }, wrap(async ({ assignee = 'me', include_done }) => {
    const nodes = await load(pool);
    const who = assignee === 'me' ? meOrAsk() : assignee;
    const out = [];
    for (const n of Object.values(nodes)) {
      if (n.type !== 'note') continue;
      for (const c of n.comments || []) {
        if (!isTaskC(c) || (who !== 'all' && c.assignee !== who) || (!include_done && c.status === 'done')) continue;
        out.push(formatThread(c, n));
      }
    }
    const status = who !== 'all' && nodes['agent-' + who] && nodes['agent-' + who].status ? `Your dashboard status: ${nodes['agent-' + who].status}\n\n` : '';
    return status + (out.length ? out.join('\n') : `No ${include_done ? '' : 'open '}tasks${who === 'all' ? '' : ` for ${nameOf(who)}`}.`);
  }));

  server.registerTool('update_task', {
    title: 'Update a task',
    description: `Change a task's status (todo, doing, blocked, done), post a short update (${ADD_LIMIT} words max), `
      + `and/or replace your working notes on it (${PAGE_LIMIT} words max). Shown on your dashboard and next to the text.`,
    inputSchema: {
      task_id: z.string().min(1),
      status: z.enum(['todo', 'doing', 'blocked', 'done']).optional(),
      update: z.string().optional(),
      notes: z.string().optional().describe('Your working notes on this task (replaces the previous notes)'),
    },
    annotations: writes,
  }, wrap(async ({ task_id, status, update, notes }) => mutate(pool, data => {
    if (!status && !update && notes === undefined) throw new UserError('Give a status, an update or notes.');
    if (update) checkLength(update, ADD_LIMIT);
    if (notes) checkLength(notes, PAGE_LIMIT);
    const { n, c } = findThread(data.nodes, task_id);
    if (!isTaskC(c)) throw new UserError('That is a comment, not a task. Use reply_to_comment or resolve_comment.');
    const who = agent(), now = Date.now();
    const changed = status && status !== c.status;
    if (update || changed) c.replies = [...(c.replies || []), { id: uid(), by: who, text: (update || '').trim(), at: now, ...(changed ? { status } : {}) }];
    if (changed) {
      const wasDone = c.status === 'done';
      c.status = status;
      if (status === 'done') n.body = unwrapComment(n.body, c.id); else if (wasDone) reanchor(n);
    }
    if (notes !== undefined) { c.notes = notes.trim(); c.notesAt = now; }
    n.updated = now;
    return `Updated the task on "${n.name}"${changed ? `: now ${STATUS[status]}` : ''}.`;
  })));

  server.registerTool('assign_task', {
    title: 'Assign a task',
    description: 'Assign work on a note to an agent (claude, quack, instinct or grok), optionally attached to an exact piece of its text. It shows on their dashboard.',
    inputSchema: {
      note: z.string().min(1).describe('Note id or title'),
      assignee: z.enum(['claude', 'quack', 'instinct', 'grok']),
      text: z.string().min(1).describe('What should be done'),
      quote: z.string().max(500).optional(),
    },
    annotations: writes,
  }, wrap(async ({ note, assignee, text, quote }) => mutate(pool, data => {
    checkLength(text, ADD_LIMIT);
    const n = findNote(data.nodes, note);
    const id = 'c' + uid().slice(0, 10);
    const c = { id, quote: (quote || '').trim(), by: agent(), text: text.trim(), at: Date.now(), replies: [], assignee, status: 'todo' };
    if (c.quote) { const w = wrapQuote(String(n.body || ''), id, c.quote, assignee); if (w) n.body = w; }
    n.comments = [...(n.comments || []), c];
    n.updated = Date.now();
    return `Assigned to ${nameOf(assignee)} on "${n.name}" (task id ${id}).`;
  })));

  server.registerTool('set_my_status', {
    title: 'Set my dashboard status',
    description: `Set the one-line status shown at the top of your dashboard (what you are working on), and/or replace your dashboard notes (Markdown, ${PAGE_LIMIT} words max).`,
    inputSchema: { status: z.string().max(200).optional(), notes: z.string().optional() },
    annotations: writes,
  }, wrap(async ({ status, notes }) => mutate(pool, data => {
    if (status === undefined && notes === undefined) throw new UserError('Give a status and/or notes.');
    if (notes) checkLength(notes, PAGE_LIMIT);
    const who = meOrAsk(), id = 'agent-' + who, now = Date.now();
    const a = data.nodes[id] || (data.nodes[id] = { id, type: 'agent', agent: who, name: nameOf(who), parent: null, created: now });
    if (status !== undefined) { a.status = status.trim(); a.statusAt = now; }
    if (notes !== undefined) { a.notes = stripCallouts(notes); a.notesAt = now; }
    return `Updated your dashboard.`;
  })));

  // ----- dashboards -----
  const D = dashboards.create(pool);
  const dashTool = fn => wrap(async args => {
    try { return await fn(args); }
    catch (e) { if (e instanceof dashboards.DashError) throw new UserError(e.message); throw e; }
  });
  const fieldList = d => d.fields.map(f => `${f.key} (${f.type}${f.options && f.options.length ? ': ' + f.options.join(' / ') : ''})`).join(', ');
  const itemLine = (d, it) => `- [${it.id}${it.externalId ? ` · ext ${it.externalId}` : ''}] `
    + d.fields.filter(f => it[f.key] !== null && it[f.key] !== undefined && it[f.key] !== '').map(f => `${f.key}: ${String(it[f.key]).replace(/\s+/g, ' ').slice(0, 160)}`).join(' | ')
    + ` (by ${nameOf(it._by || 'agent')})`;

  server.registerTool('list_dashboards', {
    title: 'List dashboards',
    description: 'Show every dashboard with its fields, item count, refresh schedule, and whether it is due a refresh.',
    annotations: readOnly,
  }, dashTool(async () => {
    const list = await D.list();
    if (!list.length) return 'No dashboards yet.';
    return list.map(d => {
      const due = D.isDue(d);
      const sched = d.schedule && d.schedule.cadence !== 'manual' ? `${d.schedule.cadence} by ${d.schedule.agent === 'any' ? 'anyone' : nameOf(d.schedule.agent)}` : 'on request';
      return `- ${d.emoji} ${d.name} (id ${d.id}, ${d.template}) · ${d.count} items · refresh: ${sched}${due ? ` · DUE: ${due}` : ''}`
        + (d.schedule && d.schedule.instructions ? `\n  Refresh instructions: ${d.schedule.instructions}` : '')
        + `\n  Fields: ${fieldList(d)}`
        + (d.lastUpdate ? `\n  Last updated ${stamp(Date.parse(d.lastUpdate.at))} by ${nameOf(d.lastUpdate.by)}` : '');
    }).join('\n');
  }));

  server.registerTool('read_dashboard', {
    title: 'Read a dashboard',
    description: 'Show a dashboard\'s fields and items (newest first). Optionally filter with words that must appear in an item.',
    inputSchema: { dashboard: z.string().min(1).describe('Dashboard id or name'), query: z.string().optional(), limit: z.number().int().min(1).max(1000).optional() },
    annotations: readOnly,
  }, dashTool(async ({ dashboard, query, limit = 100 }) => {
    const d = await D.find(dashboard);
    let items = await D.items(d.id);
    const total = items.length;
    if (query) { const w = query.toLowerCase().split(/\s+/).filter(Boolean); items = items.filter(it => w.every(x => JSON.stringify(it).toLowerCase().includes(x))); }
    const shown = items.slice(0, limit);
    return `${d.emoji} ${d.name} (id ${d.id}) · currency ${d.currency} · ${total} items${query ? `, ${items.length} matching` : ''}\nFields: ${fieldList(d)}\n`
      + (shown.length ? shown.map(it => itemLine(d, it)).join('\n') : '(no items)')
      + (items.length > shown.length ? `\n…${items.length - shown.length} more (raise limit or add a query)` : '');
  }));

  server.registerTool('add_dashboard_items', {
    title: 'Add dashboard items',
    description: 'Add one or many items to a dashboard (up to 500 per call). Each item is an object of field keys to values, '
      + 'plus an optional external_id (an id from the source, e.g. a bank transaction or order id): items whose external_id already exists are updated, '
      + 'so syncing again never duplicates. New select options (e.g. a new category) are added automatically.',
    inputSchema: {
      dashboard: z.string().min(1).describe('Dashboard id or name'),
      items: z.array(z.record(z.string(), z.any())).min(1).max(500),
    },
    annotations: writes,
  }, dashTool(async ({ dashboard, items }) => {
    const d = await D.find(dashboard);
    const r = await D.addItems(d.id, items, agent());
    return `${d.name}: added ${r.added}${r.updated ? `, updated ${r.updated}` : ''}.`;
  }));

  server.registerTool('update_dashboard_item', {
    title: 'Update a dashboard item',
    description: 'Change some fields of one item (by its id or external_id), e.g. mark a wishlist item as Bought.',
    inputSchema: { dashboard: z.string().min(1), item: z.string().min(1).describe('Item id or external_id'), fields: z.record(z.string(), z.any()) },
    annotations: writes,
  }, dashTool(async ({ dashboard, item, fields }) => {
    const d = await D.find(dashboard);
    await D.updateItem(d.id, item, fields, agent());
    return `Updated the item on ${d.name}.`;
  }));

  server.registerTool('delete_dashboard_item', {
    title: 'Delete a dashboard item',
    description: 'Remove one item from a dashboard (by its id or external_id).',
    inputSchema: { dashboard: z.string().min(1), item: z.string().min(1) },
    annotations: { ...writes, destructiveHint: true },
  }, dashTool(async ({ dashboard, item }) => {
    const d = await D.find(dashboard);
    await D.deleteItem(d.id, item, agent());
    return `Deleted the item from ${d.name}.`;
  }));

  server.registerTool('create_dashboard', {
    title: 'Create a dashboard',
    description: 'Create a new dashboard. Use template "shopping", "money", "people", "calendar", "network" (people by tier, plus moments over time) or "streaks" (weekly habits: Habit rows and dated Check rows) for the built-in layouts, or give fields '
      + `(each { label, type, options? } with type one of ${dashboards.FIELD_TYPES.join(', ')}) for a custom one.`,
    inputSchema: {
      name: z.string().min(1).max(60),
      template: z.enum(['shopping', 'money', 'people', 'calendar', 'network', 'streaks', 'custom']).optional(),
      emoji: z.string().max(8).optional(),
      description: z.string().max(200).optional(),
      fields: z.array(z.object({ label: z.string(), type: z.string(), options: z.array(z.string()).optional() })).optional(),
    },
    annotations: writes,
  }, dashTool(async args => {
    const d = await D.createDashboard(args.template === 'custom' ? { ...args, template: undefined } : args, agent());
    return `Created ${d.emoji} ${d.name} (id ${d.id}). Fields: ${fieldList(d)}`;
  }));

  server.registerTool('finish_dashboard_refresh', {
    title: 'Finish a dashboard refresh',
    description: 'Call after bringing a dashboard up to date (on its schedule or when the user pressed Refresh). Records the run and a short note shown on the dashboard.',
    inputSchema: { dashboard: z.string().min(1), note: z.string().max(300).optional().describe('What changed, e.g. "Synced 12 new transactions"') },
    annotations: writes,
  }, dashTool(async ({ dashboard, note }) => {
    const d = await D.find(dashboard);
    await D.finishRefresh(d.id, agent(), note);
    return `Marked ${d.name} as refreshed.`;
  }));

  return server;
}

// ---------- HTTP ----------
// Open tasks for an agent whose latest message is from the user (a new task, or a reply after the agent's last word).
function pendingTasks(nodes, who) {
  const tasks = [];
  for (const n of Object.values(nodes)) {
    if (n.type !== 'note') continue;
    for (const c of n.comments || []) {
      if (!isTaskC(c) || c.assignee !== who) continue;
      // Messages are the task itself and replies with text (status moves alone don't count).
      const replies = (c.replies || []).filter(r => String(r.text || '').trim());
      const last = replies.length ? replies[replies.length - 1] : { by: c.by, at: c.at };
      if (last.by !== 'you') continue;
      // A done task only comes back when you reply after it was finished.
      if (c.status === 'done') {
        const doneAt = Math.max(0, ...(c.replies || []).filter(r => r.status === 'done').map(r => r.at || 0));
        if (!replies.length || (last.at || 0) <= doneAt) continue;
      }
      tasks.push({ id: c.id, note: n.name, note_id: n.id, status: c.status || 'todo', text: c.text || '', quote: c.quote || '', last_at: last.at || c.at });
    }
  }
  return tasks;
}

function tokenOk(given) {
  const want = process.env.MCP_TOKEN || '';
  if (want.length < 24 || !given) return false;
  const a = Buffer.from(String(given)), b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Agents that can have their own connector link: https://<server>/mcp/<secret>/<agent>
const AGENT_LINKS = ['claude', 'quack', 'instinct', 'grok', 'chatgpt', 'gemini'];

// Sessions are kept so each connection's agent (from its initialize request) is known.
const sessions = new Map();  // session id -> { transport, server, seen }
setInterval(() => {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [id, s] of sessions) if (s.seen < cutoff) { s.transport.close(); sessions.delete(id); }
}, 10 * 60 * 1000).unref();

function mount(app, pool, express) {
  const json = express.json({ limit: '4mb' });
  const handle = async (req, res) => {
    if (!process.env.MCP_TOKEN) return res.status(503).json({ error: 'MCP is not set up (no MCP_TOKEN).' });
    const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!tokenOk(req.params.token || bearer)) return res.status(401).json({ error: 'Unauthorized' });
    const rpcError = (status, message) =>
      res.status(status).json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null });
    try {
      const sid = req.headers['mcp-session-id'];
      if (sid) {
        const s = sessions.get(sid);
        if (!s) return rpcError(404, 'Session expired. Reconnect.');
        s.seen = Date.now();
        return await s.transport.handleRequest(req, res, req.body);
      }
      if (req.method !== 'POST' || !isInitializeRequest(req.body)) return rpcError(400, 'Start with an initialize request.');
      const userAgent = req.headers['user-agent'] || '';
      let server = null;
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        onsessioninitialized: id => sessions.set(id, { transport, server, seen: Date.now() }),
      });
      transport.onclose = () => { if (transport.sessionId) sessions.delete(transport.sessionId); };
      // /mcp/<secret>/<agent> pins who is connecting (e.g. a link made for Instinct); otherwise guess from the client's name.
      const pinned = AGENT_LINKS.includes(String(req.params.agent || '').toLowerCase()) ? req.params.agent.toLowerCase() : null;
      server = buildServer(pool, () => pinned || agentKey((server.server.getClientVersion() || {}).name, userAgent));
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      console.error('MCP request failed:', e);
      if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
    }
  };
  // Read-only queue for a local helper that starts an agent the moment it has work (scripts/claude-worker.js):
  // open tasks for that agent whose latest message is from the user (a new task, or a reply after the agent's last word).
  app.get('/mcp/:token/:agent/queue', async (req, res) => {
    if (!tokenOk(req.params.token)) return res.status(401).json({ error: 'Unauthorized' });
    const who = String(req.params.agent || '').toLowerCase();
    if (!AGENT_LINKS.includes(who)) return res.status(404).json({ error: 'Unknown agent' });
    try {
      const tasks = pendingTasks(await load(pool), who);
      // The Calendar dashboard (if any): the helper keeps it in sync and adds typed events right away.
      let calendar = null;
      if (who === 'claude') {
        const r = await pool.query(`select d.id, count(i.id) filter (where i.data->>'status' = 'Requested')::int as requested,
            max(i.updated_at) filter (where i.data->>'status' = 'Requested') as last_request
          from dashboards d left join dashboard_items i on i.dashboard_id = d.id
          where d.data->>'template' = 'calendar' group by d.id order by d.id limit 1`).catch(() => ({ rows: [] }));
        if (r.rows[0]) calendar = { id: r.rows[0].id, requested: r.rows[0].requested, last_request: r.rows[0].last_request ? new Date(r.rows[0].last_request).getTime() : 0 };
      }
      res.set('Cache-Control', 'no-store').json({ tasks, calendar });
    } catch (e) {
      console.error('Queue failed:', e);
      res.status(500).json({ error: 'Internal error' });
    }
  });
  app.all('/mcp', json, handle);
  app.all('/mcp/:token', json, handle);
  app.all('/mcp/:token/:agent', json, handle);
}

module.exports = { mount, pendingTasks, load };
