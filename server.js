// Notes app server: serves public/ and stores all notes as one JSON document in Postgres.
// Env: DATABASE_URL (Postgres), APP_PASSWORD (required; the sign-in password), PORT.
const express = require('express');
const { Pool } = require('pg');
const path = require('path');
const { preview } = require('./preview');
const { fixWriting, FixError } = require('./fix');
const { pickIcons } = require('./iconpick');
const versions = require('./versions');
const dashboards = require('./dashboards');
const pageIcons = require('./pageicons');
const files = require('./files');
const scratch = require('./scratch');
const links = require('./links');
const assist = require('./assist');
const mcp = require('./mcp');

const PORT = process.env.PORT || 3000;
const PASSWORD = process.env.APP_PASSWORD || '';
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : false,
});
// A dropped idle connection (database restart, network blip) must not crash the server; the pool reconnects.
pool.on('error', e => console.error('Database connection dropped:', e.message));

const app = express();
app.disable('x-powered-by');

// Health check stays public so Railway can probe it.
app.get('/health', async (req, res) => {
  try { await pool.query('select 1'); res.send('ok'); }
  catch (e) { res.status(500).send('db unreachable'); }
});

// MCP endpoint for Claude. Protected by its own secret (MCP_TOKEN), not the app password.
mcp.mount(app, pool, express);

// Public PWA assets (icons, manifest, service worker): iOS fetches these without session cookies
// when adding to the Home Screen or refreshing icons. Contains no user data.
const publicDir = path.join(__dirname, 'public');
app.get('/manifest.webmanifest', (req, res) => {
  res.type('application/manifest+json').sendFile(path.join(publicDir, 'manifest.webmanifest'));
});
app.get(['/apple-touch-icon.png', '/apple-touch-icon-precomposed.png'], (req, res) => {
  res.set('Cache-Control', 'public, max-age=604800').sendFile(path.join(publicDir, 'pwa', 'apple-touch-icon.png'));
});
app.get('/favicon.ico', (req, res) => {
  res.set('Cache-Control', 'public, max-age=604800').sendFile(path.join(publicDir, 'pwa', 'favicon-32.png'));
});
app.get('/sw.js', (req, res) => {
  res.set('Cache-Control', 'no-cache').set('Service-Worker-Allowed', '/').sendFile(path.join(publicDir, 'sw.js'));
});
app.use('/pwa', express.static(path.join(publicDir, 'pwa'), { maxAge: '7d' }));

// Sign-in page and year-long session cookie (auth.js). Everything after this needs a session.
require('./auth').setup(app, express, PASSWORD);

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0 }));

// Product card preview for a pasted link. Results are cached in memory for an hour.
const previewCache = new Map();
app.get('/api/preview', async (req, res) => {
  const url = String(req.query.url || '');
  const hit = previewCache.get(url);
  if (hit && Date.now() - hit.at < 3600_000) return res.json(hit.data);
  try {
    const data = await preview(url);
    previewCache.set(url, { at: Date.now(), data });
    if (previewCache.size > 500) previewCache.delete(previewCache.keys().next().value);
    res.json(data);
  } catch (e) {
    res.status(422).json({ error: 'Could not read that link' });
  }
});

// AI proofreading of one note.
app.post('/api/fix', async (req, res) => {
  try {
    const markdown = (req.body || {}).markdown;
    const fixed = await fixWriting(markdown);
    res.json({ markdown: fixed, changed: fixed !== markdown });
  } catch (e) {
    if (!(e instanceof FixError)) console.error(e);
    res.status(e.status || 500).json({ error: e instanceof FixError ? e.message : 'Something went wrong.' });
  }
});

// AI icon choice for page / folder / section titles.
app.post('/api/icons', async (req, res) => {
  try {
    res.json({ icons: await pickIcons((req.body || {}).items) });
  } catch (e) {
    if (!e.status) console.error(e);
    res.status(e.status || 502).json({ error: e.status === 503 ? e.message : 'Could not pick icons right now.' });
  }
});

app.get('/api/data', async (req, res, next) => {
  try {
    const { rows } = await pool.query('select data, version from store where id = 1');
    res.set('Cache-Control', 'no-store').json(rows[0] || { data: null, version: 0 });
  } catch (e) { next(e); }
});

// Save with optimistic locking: the client sends the version it last saw.
// If someone else saved in between, reply 409 with the current copy so the client can merge.
app.put('/api/data', async (req, res, next) => {
  try {
    const { data, version } = req.body || {};
    if (!data || typeof data.nodes !== 'object' || !Number.isInteger(version)) {
      return res.status(400).json({ error: 'Expected { data: { nodes }, version }' });
    }
    // One transaction: check the version, save, and record note history.
    const db = await pool.connect();
    try {
      await db.query('begin');
      const cur = (await db.query('select data, version from store where id = 1 for update')).rows[0];
      if (cur && cur.version !== version) {
        await db.query('rollback');
        return res.status(409).json(cur);
      }
      const saved = cur
        ? await db.query('update store set data = $1, version = version + 1, updated_at = now() where id = 1 returning version', [data])
        : await db.query('insert into store (id, data, version, updated_at) values (1, $1, 1, now()) returning version', [data]);
      await versions.snapshot(db, cur && cur.data, data);
      await db.query('commit');
      res.json({ version: saved.rows[0].version });
    } catch (e) {
      await db.query('rollback').catch(() => {});
      throw e;
    } finally {
      db.release();
    }
  } catch (e) { next(e); }
});

versions.routes(app, pool);
dashboards.routes(app, pool);
pageIcons.routes(app, pool, express);
files.routes(app, pool, express);
scratch.routes(app);
links.routes(app);
assist.routes(app, pool);

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Server error' });
});

pool.query(`create table if not exists store (
  id int primary key,
  data jsonb not null,
  version int not null,
  updated_at timestamptz not null default now()
);
${versions.SCHEMA}
${dashboards.SCHEMA}
${pageIcons.SCHEMA}
${files.SCHEMA}`).then(() => {
  app.listen(PORT, () => {
    console.log(`Notes listening on :${PORT}`);
    require('./quack').create(pool).start();   // Quack, the in-house agent (needs OPENAI_API_KEY)
  });
}).catch(err => {
  console.error('Could not reach the database:', err.message);
  process.exit(1);
});
