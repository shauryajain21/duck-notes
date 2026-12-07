// Scratchpad sorting: Claude reads a jotted task or thought and says which section it belongs in,
// whether it is a task or a thought, and when it is due. Needs ANTHROPIC_API_KEY (the same key as Fix writing).
const Anthropic = require('@anthropic-ai/sdk');

let client = null;
const getClient = () => (client ||= new Anthropic());

const SYSTEM = `You sort a person's scratchpad. For each jotted item decide:
- kind: "task" (something to do) or "thought" (an idea, note, or reflection).
- section: a short Title Case heading (1–3 words) grouping it with similar items, e.g. Work, Personal, Errands, Ideas, Health, Linkup.
  Reuse one of the existing sections when it fits; only invent a new one when none does.
- due: for tasks, a date "YYYY-MM-DD" if the item or the given due hint implies one (resolve words like "tomorrow", "Friday",
  "next week" against today's date), "someday" if it has no deadline or says someday/eventually, or null for thoughts.
- text: the item, tidied (fix obvious typos, drop the date words you turned into the due date). Keep the person's voice.
Reply with only a JSON array, one object per item in order: [{"kind":"task","section":"Work","due":"2026-12-09","text":"..."}].`;

const clean = s => String(s || '').replace(/\s+/g, ' ').trim();

async function sortItems({ items, sections, today }) {
  const list = (Array.isArray(items) ? items : []).slice(0, 20)
    .map(it => ({ text: clean(it && it.text).slice(0, 500), due: clean(it && it.due).slice(0, 20) || undefined }))
    .filter(it => it.text);
  if (!list.length) return [];
  const fallback = () => list.map(it => ({ kind: 'task', section: 'Inbox', due: it.due || 'someday', text: it.text }));
  if (!process.env.ANTHROPIC_API_KEY) return fallback();
  const msg = await getClient().messages.create({
    model: 'claude-haiku-5-5',
    max_tokens: 1500,
    system: SYSTEM,
    messages: [{ role: 'user', content: JSON.stringify({
      today: /^\d{4}-\d{2}-\d{2}$/.test(today || '') ? today : new Date().toISOString().slice(0, 10),
      existing_sections: (Array.isArray(sections) ? sections : []).map(clean).filter(Boolean).slice(0, 30),
      items: list,
    }) }],
  });
  const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
  const m = text.match(/\[[\s\S]*\]/);
  let out;
  try { out = m ? JSON.parse(m[0]) : null; } catch (e) { out = null; }
  if (!Array.isArray(out)) return fallback();
  return list.map((it, i) => {
    const r = out[i] || {};
    const kind = r.kind === 'thought' ? 'thought' : 'task';
    const section = clean(r.section).replace(/[#\n]/g, '').slice(0, 40) || 'Inbox';
    const due = kind === 'thought' ? null : (/^\d{4}-\d{2}-\d{2}$/.test(r.due || '') ? r.due : 'someday');
    return { kind, section, due, text: clean(r.text).slice(0, 500) || it.text };
  });
}

function routes(app) {
  app.post('/api/scratch/sort', async (req, res) => {
    try {
      res.json({ items: await sortItems(req.body || {}) });
    } catch (e) {
      console.error('Scratch sort failed:', e.message);
      const items = ((req.body || {}).items || []).map(it => ({ kind: 'task', section: 'Inbox', due: (it && it.due) || 'someday', text: clean(it && it.text) }));
      res.json({ items, fallback: true });
    }
  });
}

module.exports = { routes, sortItems };
