// Picks a tasteful icon for each page, folder or section title from the curated Lucide set
// (icon-names.json). Needs ANTHROPIC_API_KEY.
const Anthropic = require('@anthropic-ai/sdk');
const NAMES = require('./icon-names.json');
const ALLOWED = new Set(NAMES);

let client = null;
const getClient = () => (client ||= new Anthropic());

const SYSTEM = `You choose icons for a personal notes app. For each item you get its id, kind (page, folder or section),
title and sometimes the start of its text. Pick the one icon from the allowed list that best captures what the item is about.
Have taste: prefer a specific, evocative icon over a generic one (avoid FileText, Folder and Library unless nothing fits).
Proper nouns: think about what the name refers to (a product, a company, a place, a person) and pick for that.
Allowed icons: ${NAMES.join(', ')}.
Reply with only a JSON object mapping each id to an icon name, e.g. {"a1": "Rocket"}.`;

async function pickIcons(items) {
  if (!process.env.ANTHROPIC_API_KEY) { const e = new Error('No API key on the server.'); e.status = 503; throw e; }
  const clean = (Array.isArray(items) ? items : []).slice(0, 40)
    .filter(it => it && typeof it.id === 'string' && typeof it.title === 'string' && it.title.trim())
    .map(it => ({ id: it.id.slice(0, 64), kind: ['page', 'folder', 'section'].includes(it.kind) ? it.kind : 'page',
      title: it.title.slice(0, 120), ...(typeof it.hint === 'string' && it.hint.trim() ? { text: it.hint.slice(0, 200) } : {}) }));
  if (!clean.length) return {};
  const msg = await getClient().messages.create({
    model: 'claude-haiku-5-5',
    max_tokens: 1500,
    system: SYSTEM,
    messages: [{ role: 'user', content: JSON.stringify(clean) }],
  });
  const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return {};
  let parsed;
  try { parsed = JSON.parse(m[0]); } catch (e) { return {}; }
  const out = {};
  for (const it of clean) if (ALLOWED.has(parsed[it.id])) out[it.id] = parsed[it.id];
  return out;
}

module.exports = { pickIcons };
