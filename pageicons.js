// AI-drawn page icons: one small illustration that sums up a whole page, drawn by OpenAI's image API.
// Pictures live in their own table (not in the notes document) and are served behind the sign-in.
// Needs OPENAI_API_KEY on the server (set it with: zsh scripts/set-ai-key.sh openai).
const SCHEMA = `
create table if not exists images (
  id text primary key,
  mime text not null,
  data bytea not null,
  created_at timestamptz not null default now()
);
create table if not exists page_icons (
  id text primary key,
  mime text not null,
  data bytea not null,
  updated_at timestamptz not null default now()
);`;

const MODEL = () => process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2';

// Plain text of a page: no Markdown marks, HTML, images or agent markers.
function plain(body) {
  return String(body || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^:::.*$/gm, ' ')
    .replace(/[#>*_`~\[\]()|-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function prompt(n) {
  const text = plain(n.body).slice(0, 1400);
  return [
    'Draw one small app-icon style illustration that captures what this whole note is about.',
    `Note title: ${String(n.name || 'Untitled').slice(0, 120)}`,
    text ? `Note text (excerpt): ${text}` : '',
    'Style: a single centred object or tiny scene, soft warm colours, gentle shading, rounded friendly shapes,',
    'like a polished emoji or sticker. No text, letters or numbers. Plain flat warm off-white background (#fbfaf8),',
    'nothing touching the edges. Readable at 32 pixels.',
  ].filter(Boolean).join('\n');
}

async function draw(n) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) { const e = new Error('Add an OpenAI key first: run zsh scripts/set-ai-key.sh openai'); e.status = 503; throw e; }
  const res = await fetch(`${process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1'}/images/generations`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL(), prompt: prompt(n), n: 1, size: '1024x1024',
      quality: 'low', output_format: 'webp', output_compression: 40,  // shown at icon size, so keep the file small
    }),
    signal: AbortSignal.timeout(120000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (json.error && json.error.message) || `OpenAI returned HTTP ${res.status}`;
    console.error('Page icon failed:', res.status, msg);
    const e = new Error(res.status === 401 ? 'OpenAI refused the key. Set it again with: zsh scripts/set-ai-key.sh openai'
      : res.status === 429 ? 'OpenAI says the key is out of credit or rate-limited. Try again later.'
      : /safety|moderation/i.test(msg) ? 'OpenAI declined to draw this page.' : `OpenAI: ${String(msg).slice(0, 200)}`);
    e.status = res.status === 401 || res.status === 429 ? res.status : 502;
    throw e;
  }
  const b64 = json.data && json.data[0] && json.data[0].b64_json;
  if (!b64) { const e = new Error('OpenAI sent no picture back.'); e.status = 502; throw e; }
  return { mime: 'image/webp', data: Buffer.from(b64, 'base64') };
}

const crypto = require('crypto');
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'];

function routes(app, pool, express) {
  // Pictures you paste or drop into a page. The page stores ![](/api/images/<id>).
  if (express) {
    app.post('/api/images', express.raw({ type: IMAGE_TYPES, limit: '12mb' }), async (req, res, next) => {
      try {
        const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        if (!IMAGE_TYPES.includes(mime) || !Buffer.isBuffer(req.body) || !req.body.length) return res.status(415).json({ error: 'Send a PNG, JPEG, GIF, WebP or AVIF picture.' });
        const id = crypto.randomBytes(12).toString('base64url');
        await pool.query('insert into images (id, mime, data) values ($1, $2, $3)', [id, mime, req.body]);
        res.json({ id, url: `/api/images/${id}` });
      } catch (e) { next(e); }
    });
  }
  app.get('/api/images/:id', async (req, res, next) => {
    try {
      const row = (await pool.query('select mime, data from images where id = $1', [req.params.id])).rows[0];
      if (!row) return res.status(404).end();
      res.set('Content-Type', row.mime).set('Cache-Control', 'private, max-age=31536000, immutable').set('X-Content-Type-Options', 'nosniff').send(row.data);
    } catch (e) { next(e); }
  });

  const note = async id => {
    const row = (await pool.query('select data from store where id = 1')).rows[0];
    const n = row && row.data && row.data.nodes && row.data.nodes[id];
    return n && n.type === 'note' ? n : null;
  };

  // Draw (or redraw) the icon for one page. Returns a version number the app puts in the picture's URL.
  app.post('/api/page-icon/:id', async (req, res) => {
    try {
      const n = await note(req.params.id);
      if (!n) return res.status(404).json({ error: 'No such page.' });
      const img = await draw(n);
      await pool.query(`insert into page_icons (id, mime, data, updated_at) values ($1, $2, $3, now())
        on conflict (id) do update set mime = excluded.mime, data = excluded.data, updated_at = now()`, [n.id, img.mime, img.data]);
      res.json({ v: Date.now() });
    } catch (e) {
      if (!e.status) console.error(e);
      res.status(e.status || 500).json({ error: e.status ? e.message : 'Could not draw an icon right now.' });
    }
  });

  app.get('/api/page-icon/:id', async (req, res, next) => {
    try {
      const row = (await pool.query('select mime, data from page_icons where id = $1', [req.params.id])).rows[0];
      if (!row) return res.status(404).end();
      res.set('Content-Type', row.mime).set('Cache-Control', 'private, max-age=31536000, immutable').send(row.data);
    } catch (e) { next(e); }
  });

  app.delete('/api/page-icon/:id', async (req, res, next) => {
    try {
      await pool.query('delete from page_icons where id = $1', [req.params.id]);
      res.json({ ok: true });
    } catch (e) { next(e); }
  });
}

module.exports = { SCHEMA, routes, prompt };
