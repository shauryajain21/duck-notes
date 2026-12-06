// Version history for notes, kept in Postgres.
// Every save compares the notes before and after. A changed note gets a snapshot; edits within
// SESSION_MS of the last snapshot update it in place, so a version is roughly one editing session.
// A deleted note gets a final "deleted" snapshot so it can be brought back.
const SESSION_MS = 10 * 60 * 1000;

const SCHEMA = `
create table if not exists note_versions (
  id bigserial primary key,
  note_id text not null,
  name text not null,
  body text not null,
  kind text not null default 'edit',        -- 'edit' or 'deleted'
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists note_versions_note on note_versions (note_id, id desc);
create index if not exists note_versions_deleted on note_versions (kind, id desc);`;

const notesOf = data => {
  const out = {};
  for (const n of Object.values((data && data.nodes) || {})) {
    if (n && n.type === 'note' && typeof n.id === 'string') out[n.id] = { name: String(n.name || ''), body: String(n.body || '') };
  }
  return out;
};

// Called inside the save transaction with the document before and after the save.
async function snapshot(db, before, after) {
  const prev = notesOf(before), next = notesOf(after);
  for (const [id, n] of Object.entries(next)) {
    const o = prev[id];
    if (o && o.name === n.name && o.body === n.body) continue;
    const { rows } = await db.query(
      'select id, kind, created_at from note_versions where note_id = $1 order by id desc limit 1', [id]);
    const last = rows[0];
    // First change to a note made before history existed: keep how it looked before.
    if (!last && o && (o.body || o.name)) {
      await db.query(`insert into note_versions (note_id, name, body, created_at, updated_at)
        values ($1, $2, $3, now() - interval '1 second', now() - interval '1 second')`, [id, o.name, o.body]);
    }
    if (last && last.kind === 'edit' && Date.now() - new Date(last.created_at).getTime() < SESSION_MS) {
      await db.query('update note_versions set name = $2, body = $3, updated_at = now() where id = $1', [last.id, n.name, n.body]);
    } else {
      await db.query('insert into note_versions (note_id, name, body) values ($1, $2, $3)', [id, n.name, n.body]);
    }
  }
  for (const [id, o] of Object.entries(prev)) {
    if (next[id]) continue;
    await db.query(`insert into note_versions (note_id, name, body, kind) values ($1, $2, $3, 'deleted')`, [id, o.name, o.body]);
  }
}

function routes(app, pool) {
  // Versions of one note, newest first (bodies left out).
  app.get('/api/versions', async (req, res, next) => {
    try {
      const note = String(req.query.note || '');
      const { rows } = await pool.query(
        `select id, name, kind, created_at, updated_at, length(body) as chars,
                case when btrim(body) = '' then 0 else array_length(regexp_split_to_array(btrim(body), '\\s+'), 1) end as words
         from note_versions where note_id = $1 order by id desc limit 300`, [note]);
      res.set('Cache-Control', 'no-store').json(rows);
    } catch (e) { next(e); }
  });

  // One version, with its text.
  app.get('/api/versions/:id', async (req, res, next) => {
    try {
      if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ error: 'Bad id' });
      const { rows } = await pool.query(
        'select id, note_id, name, body, kind, created_at, updated_at from note_versions where id = $1', [req.params.id]);
      if (!rows.length) return res.status(404).json({ error: 'Not found' });
      res.set('Cache-Control', 'no-store').json(rows[0]);
    } catch (e) { next(e); }
  });

  // Notes that were deleted and haven't been brought back, most recent first.
  app.get('/api/deleted', async (req, res, next) => {
    try {
      const store = await pool.query('select data from store where id = 1');
      const live = notesOf(store.rows[0] && store.rows[0].data);
      const { rows } = await pool.query(
        `select distinct on (note_id) id, note_id, name, created_at
         from note_versions where kind = 'deleted' order by note_id, id desc`);
      const gone = rows.filter(r => !live[r.note_id])
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 100);
      res.set('Cache-Control', 'no-store').json(gone);
    } catch (e) { next(e); }
  });
}

module.exports = { SCHEMA, snapshot, routes };
