// "Fix writing": send a note's markdown to Claude and get it back with only spelling,
// grammar and punctuation corrected. Needs ANTHROPIC_API_KEY in the environment.
const Anthropic = require('@anthropic-ai/sdk');

const MAX_CHARS = 60_000;
const SYSTEM = `You are a careful proofreader. You receive a note written in Markdown (it may contain some HTML).
Fix only spelling mistakes, typos, grammar, punctuation and capitalization errors.
Keep the author's wording, tone, meaning, slang and structure. Do not rephrase, reorder, shorten, expand or add anything.
Keep every Markdown and HTML character exactly as it is: headings, list markers, checkboxes, links, URLs, code, line breaks and blank lines.
Never change text inside code blocks, inline code, URLs, or HTML tag attributes.
Leave markers like ⟦BLOCK 0⟧ exactly where they are.
If there is nothing to fix, return the note unchanged.
Reply with the corrected note inside <fixed></fixed> tags and nothing else.`;

let client = null;
const getClient = () => (client ||= new Anthropic());

// Product cards, subpage links and agent-callout fences carry no prose, so they are swapped for markers
// and put back afterwards.
const BLOCK_RE = /<div data-type="(?:product-list|subpage|countdown|calendar|csv)"[^>]*>[\s\S]*?<\/div>|^:::(?: agent[^\n]*)?$/gm;

class FixError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function fixWriting(markdown) {
  if (!process.env.ANTHROPIC_API_KEY) throw new FixError(503, 'Writing fixes are not set up yet (no API key on the server).');
  if (typeof markdown !== 'string') throw new FixError(400, 'Expected the note text.');
  if (!markdown.trim()) return markdown;
  if (markdown.length > MAX_CHARS) throw new FixError(413, 'This note is too long to fix in one go.');

  const blocks = [];
  const masked = markdown.replace(BLOCK_RE, m => `⟦BLOCK ${blocks.push(m) - 1}⟧`);

  let message;
  try {
    message = await getClient().beta.messages.stream({
      model: 'claude-opus-5-5',
      max_tokens: 32000,
      output_config: { effort: 'low' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{ role: 'user', content: `<note>\n${masked}\n</note>` }],
    }).finalMessage();
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      throw new FixError(502, 'The AI key on the server was rejected.');
    }
    if (e instanceof Anthropic.RateLimitError) throw new FixError(429, 'Too many requests right now. Try again in a minute.');
    if (e instanceof Anthropic.APIError) throw new FixError(502, 'The AI service had a problem. Try again.');
    throw new FixError(502, "Couldn't reach the AI service.");
  }

  if (message.stop_reason === 'refusal') throw new FixError(422, "The AI declined to edit this note.");
  if (message.stop_reason === 'max_tokens') throw new FixError(413, 'This note is too long to fix in one go.');
  const text = message.content.filter(b => b.type === 'text').map(b => b.text).join('');
  const m = text.match(/<fixed>\n?([\s\S]*?)\n?<\/fixed>/);
  if (!m) throw new FixError(502, 'The AI returned something unexpected. Nothing was changed.');

  let fixed = m[1];
  // Every card block must come back exactly once, or the reply can't be trusted.
  for (let i = 0; i < blocks.length; i++) {
    const marker = `⟦BLOCK ${i}⟧`;
    if (fixed.split(marker).length !== 2) throw new FixError(502, 'The AI changed the note layout. Nothing was changed.');
    fixed = fixed.replace(marker, () => blocks[i]);
  }
  return fixed;
}

module.exports = { fixWriting, FixError };
