// Files people drop into their notes (CSV for now). Kept in their own table, not in the notes document, and
// served only behind the sign-in, always as a download. The page stores <div data-type="csv" data-id data-name>.
const crypto = require('crypto');
const SCHEMA = `
create table if not exists files (
  id text primary key,
  name text not null,
  mime text not null,
  data bytea not null,
  created_at timestamptz not null default now()
);`;
const MAX_BYTES = 15 * 1024 * 1024;
const cleanName = s => String(s || '').replace(/[<>"\r\n\\/]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160) || 'data.csv';

async function saveFile(pool, name, data) {
  const id = crypto.randomBytes(12).toString('base64url');
  await pool.query('insert into files (id, name, mime, data) values ($1, $2, $3, $4)', [id, name, 'text/csv', data]);
  return id;
}

function routes(app, pool, express) {
  app.post('/api/files', express.raw({ type: 'text/csv', limit: MAX_BYTES }), async (req, res, next) => {
    try {
      if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(415).json({ error: 'Send a CSV file with something in it.' });
      if (req.body.includes(0)) return res.status(415).json({ error: 'That doesn’t look like a CSV. If it’s an Excel file, save it as CSV first.' });
      let name = 'data.csv';
      try { name = cleanName(decodeURIComponent(String(req.query.name || ''))); } catch (e) {}
      res.json({ id: await saveFile(pool, name, req.body), name });
    } catch (e) { next(e); }
  });
  app.get('/api/files/:id', async (req, res, next) => {
    try {
      const row = (await pool.query('select name, mime, data from files where id = $1', [req.params.id])).rows[0];
      if (!row) return res.status(404).json({ error: 'That file is gone.' });
      res.set('Content-Type', `${row.mime}; charset=utf-8`).set('Cache-Control', 'private, max-age=31536000, immutable').set('X-Content-Type-Options', 'nosniff')
        .set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(row.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}`).send(row.data);
    } catch (e) { next(e); }
  });
  app.use('/api/files', (err, req, res, next) => (err && err.type === 'entity.too.large' ? res.status(413).json({ error: 'That file is over 15 MB.' }) : next(err)));
}
module.exports = { SCHEMA, MAX_BYTES, cleanName, saveFile, routes };
