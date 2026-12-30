// Dashboards: live, structured boards (shopping, money, people, or anything custom) that you and your agents
// keep up to date. Each dashboard has fields (like spreadsheet columns) and items (rows), stored in their own
// tables so syncing thousands of transactions never touches the notes document.
const crypto = require('crypto');

const SCHEMA = `
create table if not exists dashboards (
  id text primary key, data jsonb not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table if not exists dashboard_items (
  id text primary key, dashboard_id text not null references dashboards(id) on delete cascade,
  external_id text, data jsonb not null, created_by text, updated_by text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create index if not exists dashboard_items_by_dash on dashboard_items (dashboard_id, created_at desc);
create unique index if not exists dashboard_items_external on dashboard_items (dashboard_id, external_id) where external_id is not null;
create table if not exists app_meta (key text primary key, value jsonb);
`;

const FIELD_TYPES = ['text', 'longtext', 'number', 'money', 'date', 'select', 'url', 'image', 'person'];
const CADENCES = { manual: 0, hourly: 3600e3, daily: 86400e3, weekly: 7 * 86400e3 };
const BULK_LIMIT = 5000;  // items changed in one bulk request
const WHO = ['you', 'claude', 'quack', 'instinct', 'grok', 'chatgpt', 'gemini', 'agent'];

const TEMPLATES = {
  shopping: {
    name: 'Shopping', emoji: '🛍️', color: 'rose', description: 'What you want, and what you bought.',
    fields: [
      { key: 'item', label: 'Item', type: 'text' },
      { key: 'category', label: 'Category', type: 'select', options: ['Clothes', 'Tech', 'Home', 'Books', 'Beauty', 'Food', 'Gifts', 'Other'] },
      { key: 'status', label: 'Status', type: 'select', options: ['Wishlist', 'Bought'] },
      { key: 'price', label: 'Price', type: 'money' },
      { key: 'store', label: 'Store', type: 'text' },
      { key: 'link', label: 'Link', type: 'url' },
      { key: 'image', label: 'Image', type: 'image' },
      { key: 'date', label: 'Bought on', type: 'date' },
      { key: 'notes', label: 'Notes', type: 'longtext' },
    ],
  },
  money: {
    name: 'Money', emoji: '💸', color: 'green', description: 'Daily spending, income and balances.',
    fields: [
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'description', label: 'Description', type: 'text' },
      { key: 'amount', label: 'Amount', type: 'money' },
      { key: 'type', label: 'Type', type: 'select', options: ['Spent', 'Income', 'Balance'] },
      { key: 'category', label: 'Category', type: 'select', options: ['Food', 'Groceries', 'Transport', 'Shopping', 'Bills', 'Rent', 'Fun', 'Health', 'Travel', 'Subscriptions', 'Salary', 'Other'] },
      { key: 'account', label: 'Account', type: 'text' },
      { key: 'merchant', label: 'Merchant', type: 'text' },
      { key: 'notes', label: 'Notes', type: 'longtext' },
    ],
  },
  calendar: {
    name: 'Calendar', emoji: '📅', color: 'sky', description: 'Upcoming events, synced from Google Calendar. Type a new one in plain English on Home.',
    fields: [
      { key: 'title', label: 'Event', type: 'text' },
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'time', label: 'Time', type: 'text' },
      { key: 'location', label: 'Where', type: 'text' },
      { key: 'tz', label: 'Time zone', type: 'text' },
      { key: 'status', label: 'Status', type: 'select', options: ['Requested', 'Added', 'Synced'] },
      { key: 'request', label: 'Request', type: 'longtext' },
    ],
  },
  network: {
    name: 'Network', emoji: '🕸️', color: 'violet', description: 'Your people by tier, and what you have done together over time.',
    fields: [
      { key: 'kind', label: 'Kind', type: 'select', options: ['Person', 'Moment'] },
      { key: 'person', label: 'Person', type: 'person' },
      { key: 'email', label: 'Email', type: 'text' },
      { key: 'tier', label: 'Tier', type: 'select', options: ['Tier 1', 'Tier 2', 'Tier 3'] },
      { key: 'status', label: 'Status', type: 'select', options: ['Confirmed', 'Suggested'] },
      { key: 'context', label: 'How you know them', type: 'text' },
      { key: 'org', label: 'Company', type: 'text' },
      { key: 'location', label: 'City', type: 'text' },
      { key: 'known_since', label: 'Known since', type: 'date' },
      { key: 'via', label: 'Connected through', type: 'person' },
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'type', label: 'Type of moment', type: 'select', options: ['Coffee', 'Call', 'Meeting', 'Message', 'Event', 'Other'] },
      { key: 'moment', label: 'What happened', type: 'text' },
      { key: 'notes', label: 'Notes', type: 'longtext' },
      { key: 'link', label: 'Link', type: 'url' },
      { key: 'source', label: 'Source', type: 'text' },
    ],
    schedule: {
      cadence: 'manual', agent: 'any',
      instructions: 'Two kinds of rows, always upserted by external_id so reruns never duplicate. '
        + 'Person: external_id "person:<first-last>" (lowercase), kind Person, person (full name, not an email), tier (Tier 1 = known 1+ year, see often, shared memories; '
        + 'Tier 2 = know well, talk now and then; Tier 3 = met or connected, light touch), context, city, known_since, via (who links them to the user), link, source, notes. '
        + 'Moment: external_id "moment:<first-last>:<YYYY-MM-DD>", kind Moment, person (comma-separate several), date, moment (one line), notes, source. '
        + 'Never change Tier 1 or Confirmed people. Add people you find with status Suggested, saying in notes why and where from; the user confirms them. '
        + 'Only log moments you can point to (meeting, email, calendar, message); never guess.',
    },
  },
  streaks: {
    name: 'Weekly streaks', emoji: '🔥', color: 'amber', description: 'Habits you want to keep each week, and how many weeks in a row you hit them.',
    fields: [
      { key: 'kind', label: 'Kind', type: 'select', options: ['Habit', 'Check'] },
      { key: 'habit', label: 'Habit', type: 'text' },
      { key: 'emoji', label: 'Emoji', type: 'text' },
      { key: 'target', label: 'Days per week', type: 'number' },
      { key: 'source', label: 'Tracked by', type: 'select', options: ['You', 'Intention set', 'Intention done', 'Evening reflection', 'LinkedIn'] },
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'note', label: 'Note', type: 'text' },
      { key: 'link', label: 'Link', type: 'url' },
    ],
    // Starter habits: three filled in from your daily intention, and LinkedIn posts checked by an agent.
    seed: [
      { external_id: 'habit:intention-set', kind: 'Habit', habit: 'Set my intention', emoji: '🎯', target: 6, source: 'Intention set' },
      { external_id: 'habit:intention-done', kind: 'Habit', habit: 'Hit my intention', emoji: '✅', target: 4, source: 'Intention done' },
      { external_id: 'habit:reflection', kind: 'Habit', habit: 'Evening reflection', emoji: '🌙', target: 4, source: 'Evening reflection' },
      { external_id: 'habit:linkedin-post', kind: 'Habit', habit: 'Post on LinkedIn', emoji: '💼', target: 2, source: 'LinkedIn' },
    ],
    schedule: {
      cadence: 'daily', agent: 'claude',
      instructions: 'Track the user\'s LinkedIn posting. Find their public LinkedIn profile (from the Memory page or their notes; if you cannot find it, say so in the refresh note and stop). '
        + 'Using web search (no LinkedIn login), find posts they published in the last 10 days. For each day with at least one post, upsert one row: '
        + 'external_id "check:linkedin-post:<YYYY-MM-DD>", kind Check, habit "Post on LinkedIn", date (the post date), link (the post URL), note (the first few words of the post). '
        + 'Only add posts you can link to. Never change or delete Habit rows or other check-ins; the user ticks the rest themselves.',
    },
  },
  people: {
    name: 'People', emoji: '💬', color: 'violet', description: 'Who you are in touch with, and who to catch up with.',
    fields: [
      { key: 'person', label: 'Person', type: 'person' },
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'channel', label: 'How', type: 'select', options: ['In person', 'Call', 'Text', 'WhatsApp', 'Email', 'Social'] },
      { key: 'relationship', label: 'Relationship', type: 'select', options: ['Family', 'Friend', 'Work', 'Other'] },
      { key: 'summary', label: 'What you talked about', type: 'longtext' },
      { key: 'follow_up', label: 'Follow up', type: 'text' },
    ],
  },
};

const uid = () => crypto.randomBytes(6).toString('base64url');
const keyOf = label => String(label || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'field';
const cleanWho = w => (WHO.includes(w) ? w : 'agent');

// Network: a person's city is stored in the "location" field (every existing network dashboard already has it), and
// "city" is accepted as another name for it. A dashboard given its own "city" field keeps the two apart.
const cityIsLocation = d => d.template === 'network' && d.fields.some(f => f.key === 'location') && !d.fields.some(f => f.key === 'city');
// Network fields added after the first dashboards were made. A saved dashboard without them gets them when it is read
// (and keeps them from its next save), so no migration is needed. Each goes in after the field it follows in the template.
const NETWORK_ADDED = ['email', 'org', 'type'];
function withNetworkFields(fields) {
  const out = [...fields], template = TEMPLATES.network.fields;
  for (const key of NETWORK_ADDED) {
    if (out.some(f => f.key === key)) continue;
    const n = template.findIndex(f => f.key === key), at = out.findIndex(f => f.key === template[n - 1].key);
    out.splice(at < 0 ? out.length : at + 1, 0, structuredClone(template[n]));
  }
  return out;
}
// "City: New York. Inner circle: ..." at the start of the notes (or right after a "Suggest removing: ... |" flag).
// Keep in step with netNotesCity in public/index.html.
function notesCity(notes) {
  const m = String(notes || '').replace(/^\s*(?:Suggest[^:|\n]*|Check|Review):[^|\n]*\|/i, '').match(/^\s*City:[^\S\n]*((?:\b(?:St|Ste|Mt|Ft)\.\s|[^.\n;|·]|\.(?!\s|$))+)/i);
  const c = m ? m[1].trim().replace(/\b([A-Z]\.[A-Z])$/, '$1.').slice(0, 80) : '';
  return /^(unknown|n\/?a|none|\?+|-+)$/i.test(c) ? '' : c;
}
const cityOf = item => item.city || item.location || notesCity(item.notes);

class DashError extends Error { constructor(status, message) { super(message); this.status = status; } }

function cleanFields(fields) {
  if (!Array.isArray(fields) || !fields.length) throw new DashError(400, 'A dashboard needs at least one field.');
  const seen = new Set();
  return fields.slice(0, 30).map(f => {
    const label = String(f.label || f.key || 'Field').trim().slice(0, 40);
    let key = keyOf(f.key || label);
    while (seen.has(key)) key += '_2';
    seen.add(key);
    const type = FIELD_TYPES.includes(f.type) ? f.type : 'text';
    const out = { key, label, type };
    if (type === 'select') out.options = [...new Set((f.options || []).map(o => String(o).trim()).filter(Boolean))].slice(0, 50);
    return out;
  });
}
function cleanSchedule(s = {}) {
  const cadence = Object.prototype.hasOwnProperty.call(CADENCES, s.cadence) ? s.cadence : 'manual';
  return { cadence, agent: ['claude', 'instinct', 'grok', 'any'].includes(s.agent) ? s.agent : 'any', instructions: String(s.instructions || '').slice(0, 1000) };
}

// Turn incoming values into the field's type; unknown select options are added to the field.
function coerceItem(dash, input, partial = false) {
  const data = {};
  if (cityIsLocation(dash) && 'city' in input && (input.city || !input.location)) input = { ...input, location: input.city };
  for (const f of dash.fields) {
    if (!(f.key in input)) continue;
    let v = input[f.key];
    if (v === null || v === '') { data[f.key] = null; continue; }
    if (f.type === 'number' || f.type === 'money') {
      const n = typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.\-]/g, ''));
      v = Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
    } else if (f.type === 'date') {
      const m = String(v).match(/^(\d{4}-\d{2}-\d{2})/);
      if (m) v = m[1];
      else { const d = new Date(v); v = isNaN(d) ? null : d.toISOString().slice(0, 10); }
    } else if (f.type === 'select') {
      v = String(v).trim().slice(0, 60);
      const hit = (f.options || []).find(o => o.toLowerCase() === v.toLowerCase());
      if (hit) v = hit; else (f.options = f.options || []).push(v);
    } else if (f.type === 'url' || f.type === 'image') {
      v = String(v).trim().slice(0, 2000);
      if (!/^https?:\/\//i.test(v)) v = null;
    } else v = String(v).slice(0, f.type === 'longtext' ? 4000 : 300);
    data[f.key] = v;
  }
  if (!partial && !Object.values(data).some(v => v !== null && v !== undefined)) throw new DashError(400, 'That item has no values for this dashboard\'s fields.');
  return data;
}

function create(pool) {
  const one = async (sql, args) => (await pool.query(sql, args)).rows[0];
  const all = async (sql, args) => (await pool.query(sql, args)).rows;
  const view = row => {
    if (!row) return row;
    const d = { id: row.id, ...row.data, createdAt: row.created_at, updatedAt: row.updated_at };
    // Network dashboards made before the field was called City.
    if (cityIsLocation(d)) d.fields = d.fields.map(f => (f.key === 'location' && f.label === 'Where they are' ? { ...f, label: 'City' } : f));
    if (d.template === 'network') d.fields = withNetworkFields(d.fields);
    return d;
  };

  async function ensureStarters() {
    const done = await one(`select value from app_meta where key = 'dashboards_seeded'`);
    if (done) return;
    const count = Number((await one('select count(*)::int as n from dashboards')).n);
    if (!count) for (const [i, t] of ['shopping', 'money', 'people'].entries()) await createDashboard({ template: t, order: i }, 'you');
    await pool.query(`insert into app_meta (key, value) values ('dashboards_seeded', 'true') on conflict (key) do nothing`);
  }
  // opts.today / week / month: the viewer's local dates (YYYY-MM-DD) for the headline numbers.
  async function list(opts = {}) {
    await ensureStarters();
    const day = v => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : new Date().toISOString().slice(0, 10));
    const today = day(opts.today), week = day(opts.week || today), month = day(opts.month || today.slice(0, 8) + '01');
    const rows = await all(`select d.*,
        (select count(*)::int from dashboard_items i where i.dashboard_id = d.id) as count,
        (select json_build_object(
          'wish', count(*) filter (where i.data->>'status' is distinct from 'Bought'),
          'wishTotal', coalesce(sum(nullif(i.data->>'price', '')::numeric) filter (where i.data->>'status' is distinct from 'Bought'), 0),
          'today', coalesce(sum(nullif(i.data->>'amount', '')::numeric) filter (where coalesce(i.data->>'type', 'Spent') = 'Spent' and i.data->>'date' = $1), 0),
          'month', coalesce(sum(nullif(i.data->>'amount', '')::numeric) filter (where coalesce(i.data->>'type', 'Spent') = 'Spent' and i.data->>'date' >= $3 and i.data->>'date' <= $1), 0),
          'week', count(distinct lower(i.data->>'person')) filter (where i.data->>'person' is not null and i.data->>'date' >= $2 and i.data->>'date' <= $1),
          'netPeople', count(*) filter (where i.data->>'kind' = 'Person' and i.data->>'status' is distinct from 'Suggested'),
          'netInner', count(*) filter (where i.data->>'kind' = 'Person' and i.data->>'tier' = 'Tier 1' and i.data->>'status' is distinct from 'Suggested'),
          'netSuggested', count(*) filter (where i.data->>'kind' = 'Person' and i.data->>'status' = 'Suggested'),
          'checksWeek', count(*) filter (where i.data->>'kind' = 'Check' and i.data->>'date' >= $2 and i.data->>'date' <= $1),
          'habits', count(*) filter (where i.data->>'kind' = 'Habit')
        ) from dashboard_items i where i.dashboard_id = d.id) as summary
      from dashboards d order by coalesce((d.data->>'order')::int, 999), d.created_at`, [today, week, month]);
    return rows.map(r => {
      const sm = r.summary || {};
      for (const k in sm) sm[k] = Number(sm[k]) || 0;
      return { ...view(r), count: r.count, summary: sm };
    });
  }
  async function get(id) {
    const r = await one('select * from dashboards where id = $1', [id]);
    if (!r) throw new DashError(404, 'No such dashboard.');
    return view(r);
  }
  // A dashboard by id or (case-insensitive) name, for agents.
  async function find(ref) {
    const r = String(ref || '').trim();
    const byId = await one('select * from dashboards where id = $1', [r]);
    if (byId) return view(byId);
    const rows = await all(`select * from dashboards where lower(data->>'name') = lower($1)`, [r]);
    if (rows.length === 1) return view(rows[0]);
    const names = (await list()).map(d => `"${d.name}" (id ${d.id})`).join(', ') || 'none yet';
    throw new DashError(404, rows.length ? `Several dashboards are called "${r}". Use the id.` : `No dashboard called "${r}". Dashboards: ${names}.`);
  }
  async function save(id, data) {
    await pool.query('update dashboards set data = $2, updated_at = now() where id = $1', [id, data]);
  }
  const strip = d => { const { id, createdAt, updatedAt, count, ...data } = d; return data; };

  async function createDashboard(input, by) {
    const t = TEMPLATES[input.template] || null;
    const data = {
      name: String(input.name || (t && t.name) || 'New dashboard').trim().slice(0, 60),
      emoji: String(input.emoji || (t && t.emoji) || '📊').slice(0, 8),
      color: String(input.color || (t && t.color) || 'amber').slice(0, 20),
      description: String(input.description ?? (t ? t.description : '')).slice(0, 200),
      template: t ? input.template : 'custom',
      currency: /^[A-Z]{3}$/.test(input.currency || '') ? input.currency : 'USD',
      fields: cleanFields(input.fields || (t && t.fields) || [{ label: 'Name', type: 'text' }, { label: 'Notes', type: 'longtext' }]),
      schedule: cleanSchedule(input.schedule || (t && t.schedule)),
      order: Number.isFinite(input.order) ? input.order : 100,
      createdBy: cleanWho(by), lastUpdate: null, refreshRequest: null, lastRun: null,
    };
    const id = uid();
    await pool.query('insert into dashboards (id, data) values ($1, $2)', [id, data]);
    if (t && t.seed) await addItems(id, t.seed, by);
    return get(id);
  }
  async function update(id, patch, by) {
    const d = strip(await get(id));
    if (patch.name !== undefined) d.name = String(patch.name).trim().slice(0, 60) || d.name;
    if (patch.emoji !== undefined) d.emoji = String(patch.emoji).slice(0, 8) || d.emoji;
    if (patch.color !== undefined) d.color = String(patch.color).slice(0, 20);
    if (patch.description !== undefined) d.description = String(patch.description).slice(0, 200);
    if (patch.currency !== undefined && /^[A-Z]{3}$/.test(patch.currency)) d.currency = patch.currency;
    if (patch.fields !== undefined) d.fields = cleanFields(patch.fields);
    if (patch.schedule !== undefined) d.schedule = cleanSchedule({ ...d.schedule, ...patch.schedule });
    if (patch.order !== undefined && Number.isFinite(patch.order)) d.order = patch.order;
    await save(id, d);
    return get(id);
  }
  async function remove(id) { await pool.query('delete from dashboards where id = $1', [id]); }

  const itemView = r => ({ id: r.id, externalId: r.external_id, ...r.data, _by: r.created_by, _updatedBy: r.updated_by, _at: r.created_at, _updatedAt: r.updated_at });
  async function items(id, { limit = 5000 } = {}) {
    await get(id);
    return (await all('select * from dashboard_items where dashboard_id = $1 order by created_at desc limit $2', [id, Math.min(limit, 20000)])).map(itemView);
  }
  async function touch(id, d, by, note) {
    d.lastUpdate = { at: new Date().toISOString(), by: cleanWho(by), ...(note ? { note: String(note).slice(0, 200) } : {}) };
    await save(id, d);
  }
  // Add items; any with an external_id that already exists is updated instead (so account syncs never duplicate).
  async function addItems(id, list, by) {
    const d = strip(await get(id));
    let added = 0, updated = 0;
    const ids = [];
    for (const raw of list.slice(0, 1000)) {
      const ext = raw.external_id != null && raw.external_id !== '' ? String(raw.external_id).slice(0, 200) : null;
      const data = coerceItem(d, raw, !!ext);
      if (ext) {
        const cur = await one('select * from dashboard_items where dashboard_id = $1 and external_id = $2', [id, ext]);
        if (cur) {
          await pool.query('update dashboard_items set data = $2, updated_by = $3, updated_at = now() where id = $1', [cur.id, { ...cur.data, ...data }, cleanWho(by)]);
          updated++; ids.push(cur.id); continue;
        }
      }
      const itemId = uid();
      await pool.query('insert into dashboard_items (id, dashboard_id, external_id, data, created_by, updated_by) values ($1, $2, $3, $4, $5, $5)',
        [itemId, id, ext, data, cleanWho(by)]);
      added++; ids.push(itemId);
    }
    await touch(id, d, by);
    return { added, updated, ids };
  }
  async function findItem(id, ref) {
    return one('select * from dashboard_items where dashboard_id = $1 and (id = $2 or external_id = $2)', [id, String(ref)]);
  }
  async function updateItem(id, ref, patch, by) {
    const d = strip(await get(id));
    const cur = await findItem(id, ref);
    if (!cur) throw new DashError(404, 'No such item on that dashboard.');
    const data = { ...cur.data, ...coerceItem(d, patch, true) };
    await pool.query('update dashboard_items set data = $2, updated_by = $3, updated_at = now() where id = $1', [cur.id, data, cleanWho(by)]);
    await touch(id, d, by);
    return itemView({ ...cur, data, updated_by: cleanWho(by) });
  }
  async function deleteItem(id, ref, by) {
    const d = strip(await get(id));
    const cur = await findItem(id, ref);
    if (!cur) throw new DashError(404, 'No such item on that dashboard.');
    await pool.query('delete from dashboard_items where id = $1', [cur.id]);
    await touch(id, d, by);
  }
  // Change and delete many items in one go: { update: [{ id, fields }], delete: [id] }. All of it happens or none of it,
  // so merging two people can never lose one of them halfway.
  async function bulk(id, input, by) {
    const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v), isId = v => typeof v === 'string' && !!v;
    const { update: updates = [], delete: deletes = [] } = isObject(input) ? input : {};
    if (!Array.isArray(updates) || !Array.isArray(deletes) || !updates.every(u => isObject(u) && isId(u.id) && isObject(u.fields)) || !deletes.every(isId)) {
      throw new DashError(400, 'Expected { update: [{ id, fields }], delete: [id] }.');
    }
    if (!updates.length && !deletes.length) throw new DashError(400, 'Nothing to change.');
    if (updates.length + deletes.length > BULK_LIMIT) throw new DashError(400, `Change at most ${BULK_LIMIT} items at a time.`);
    const d = strip(await get(id));
    const ids = [...new Set([...updates.map(u => u.id), ...deletes])], who = cleanWho(by);
    const db = await pool.connect();
    try {
      await db.query('begin');
      const { rows } = await db.query('select id, data from dashboard_items where dashboard_id = $1 and id = any($2::text[]) order by id for update', [id, ids]);
      if (rows.length !== ids.length) throw new DashError(404, 'Some of those items are no longer on this dashboard.');
      const data = new Map(rows.map(r => [r.id, r.data]));
      for (const u of updates) data.set(u.id, { ...data.get(u.id), ...coerceItem(d, u.fields, true) });
      const changed = [...new Set(updates.map(u => u.id))];
      if (changed.length) {
        await db.query(`update dashboard_items i set data = v.data::jsonb, updated_by = $4, updated_at = now()
          from unnest($2::text[], $3::text[]) as v(id, data) where i.dashboard_id = $1 and i.id = v.id`,
        [id, changed, changed.map(k => JSON.stringify(data.get(k))), who]);
      }
      if (deletes.length) await db.query('delete from dashboard_items where dashboard_id = $1 and id = any($2::text[])', [id, deletes]);
      await db.query('commit');
    } catch (e) {
      await db.query('rollback').catch(() => {});
      throw e;
    } finally { db.release(); }
    await touch(id, d, by);
    return { updated: new Set(updates.map(u => u.id)).size, deleted: new Set(deletes).size };
  }
  async function requestRefresh(id, by) {
    const d = strip(await get(id));
    d.refreshRequest = { at: new Date().toISOString(), by: cleanWho(by) };
    await save(id, d);
    return get(id);
  }
  async function finishRefresh(id, by, note) {
    const d = strip(await get(id));
    d.refreshRequest = null;
    d.lastRun = { at: new Date().toISOString(), by: cleanWho(by), ...(note ? { note: String(note).slice(0, 300) } : {}) };
    await touch(id, d, by, note);
    return get(id);
  }
  // Due: its schedule says so, or someone pressed Refresh since the last run.
  function isDue(d, now = Date.now()) {
    const last = d.lastRun ? Date.parse(d.lastRun.at) : 0;
    if (d.refreshRequest && Date.parse(d.refreshRequest.at) > last) return 'refresh requested';
    const every = CADENCES[(d.schedule || {}).cadence] || 0;
    if (every && now - last >= every) return `${d.schedule.cadence} refresh due`;
    return '';
  }
  return { list, get, find, createDashboard, update, remove, items, addItems, updateItem, deleteItem, bulk, requestRefresh, finishRefresh, isDue };
}

// REST routes for the app (behind the sign-in gate).
function routes(app, pool) {
  const D = create(pool);
  const h = fn => async (req, res) => {
    try { res.json(await fn(req)); }
    catch (e) {
      if (!(e instanceof DashError)) console.error('Dashboard error:', e);
      res.status(e.status || 500).json({ error: e instanceof DashError ? e.message : 'Something went wrong.' });
    }
  };
  app.get('/api/dashboards', h(req => D.list({ today: req.query.today, week: req.query.week, month: req.query.month })));
  app.post('/api/dashboards', h(req => D.createDashboard(req.body || {}, 'you')));
  app.put('/api/dashboards/:id', h(req => D.update(req.params.id, req.body || {}, 'you')));
  app.delete('/api/dashboards/:id', h(async req => { await D.remove(req.params.id); return { ok: true }; }));
  app.get('/api/dashboards/:id/items', h(req => D.items(req.params.id)));
  app.post('/api/dashboards/:id/items', h(async req => (await D.addItems(req.params.id, [req.body || {}], 'you'))));
  app.post('/api/dashboards/:id/items/bulk', h(req => D.bulk(req.params.id, req.body, 'you')));
  app.put('/api/dashboards/:id/items/:item', h(req => D.updateItem(req.params.id, req.params.item, req.body || {}, 'you')));
  app.delete('/api/dashboards/:id/items/:item', h(async req => { await D.deleteItem(req.params.id, req.params.item, 'you'); return { ok: true }; }));
  app.post('/api/dashboards/:id/refresh', h(req => D.requestRefresh(req.params.id, 'you')));
}

module.exports = { SCHEMA, FIELD_TYPES, create, routes, DashError, cityIsLocation, cityOf };
