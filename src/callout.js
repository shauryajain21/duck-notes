// Agent callout: text an AI agent added to a note, shown in a minimal translucent block with the
// agent's logo. Stored in the note's markdown as a fenced container:
//
//   ::: agent claude 2026-12-04T15:02:00.000Z
//   - [ ] oat milk
//   :::
import { Node } from '@tiptap/core';
import container from 'markdown-it-container';

const NAMES = { claude: 'Claude', quack: 'Quack', instinct: 'Instinct', grok: 'Grok', chatgpt: 'ChatGPT', gemini: 'Gemini', agent: 'An AI agent' };

// Claude-style spark: rounded rays of uneven length around a centre.
function sparkSvg() {
  const rays = [9.6, 7.2, 10.2, 6.8, 9.2, 7.6, 10, 6.6, 9.4, 7.4, 9.8, 7];
  const paths = rays.map((len, i) => {
    const a = (i / rays.length) * Math.PI * 2 - Math.PI / 2 + (i % 2 ? 0.06 : -0.04);
    const x1 = 12 + Math.cos(a) * 1.6, y1 = 12 + Math.sin(a) * 1.6;
    const x2 = 12 + Math.cos(a) * len, y2 = 12 + Math.sin(a) * len;
    return `<path d="M${x1.toFixed(2)} ${y1.toFixed(2)}L${x2.toFixed(2)} ${y2.toFixed(2)}"/>`;
  }).join('');
  return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#D97757" stroke-width="2.3" stroke-linecap="round" aria-hidden="true">${paths}</svg>`;
}
// Generic agent: a small four-point sparkle in the muted ink colour.
const sparkleSvg = () => '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">'
  + '<path d="M12 2.5c.5 4.6 2.4 6.9 7 7.5-4.6.6-6.5 2.9-7 7.5-.5-4.6-2.4-6.9-7-7.5 4.6-.6 6.5-2.9 7-7.5Z"/>'
  + '<path d="M18.5 15.5c.2 1.8 1 2.7 2.8 3-1.8.3-2.6 1.2-2.8 3-.2-1.8-1-2.7-2.8-3 1.8-.3 2.6-1.2 2.8-3Z" opacity=".6"/></svg>';

const cleanAgent = a => (String(a || '').toLowerCase().match(/^[a-z0-9-]{1,24}$/) ? String(a).toLowerCase() : 'agent');
const cleanTime = t => (/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(t || '') ? t : '');
const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function label(agent, at) {
  const who = NAMES[agent] || agent.charAt(0).toUpperCase() + agent.slice(1);
  if (!at) return `Added by ${who}`;
  const d = new Date(at);
  return `Added by ${who} · ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, `
    + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

// Instinct: a little cactus (a saguaro with two arms) in desert green.
const cactusSvg = () => '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#4f9a5e" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
  + '<path d="M12 4.5V19.5"/><path d="M12 14.5H9a1.8 1.8 0 0 1-1.8-1.8V9.5"/><path d="M12 11.5h3a1.8 1.8 0 0 0 1.8-1.8V7"/>'
  + '<path d="M8 20.5h8" stroke-width="1.6" stroke="#b8956a"/></svg>';
// Quack: a little duck head with an orange beak.
const quackSvg = () => '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="12" r="8" fill="#f2c94c"/>'
  + '<path d="M17.2 11.2h4.3a.8.8 0 0 1 .5 1.4l-1.6 1.2a2 2 0 0 1-1.2.4h-2.4z" fill="#e8772e"/><circle cx="12.6" cy="9.8" r="1.25" fill="#2b2a28"/></svg>';
// Grok: a simple dark disc with a slash.
const grokSvg = () => '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#1f1f1f"/>'
  + '<path d="M8.2 16.4 15.8 7.6" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/></svg>';
export const agentName = agent => NAMES[agent] || (agent ? agent.charAt(0).toUpperCase() + agent.slice(1) : 'Agent');
export const agentLogo = agent => (agent === 'claude' ? sparkSvg() : agent === 'quack' ? quackSvg() : agent === 'instinct' ? cactusSvg() : agent === 'grok' ? grokSvg() : sparkleSvg());
export const agentLabel = (agent, at, action) => label(cleanAgent(agent), cleanTime(at))
  .replace('Added by', action === 'rewrote' ? 'Rewritten by' : action === 'created' ? 'Written by' : 'Added by');

export const AgentCallout = Node.create({
  name: 'agentCallout',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes() {
    return { agent: { default: 'agent' }, at: { default: '' } };
  },
  parseHTML() {
    return [{
      tag: 'div[data-type="agent-callout"]',
      priority: 1000,
      getAttrs: el => ({ agent: cleanAgent(el.getAttribute('data-agent')), at: cleanTime(el.getAttribute('data-at')) }),
    }];
  },
  renderHTML({ node }) {
    return ['div', { 'data-type': 'agent-callout', 'data-agent': node.attrs.agent, 'data-at': node.attrs.at }, 0];
  },
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div');
      dom.className = 'callout';
      dom.dataset.agent = node.attrs.agent;
      dom.title = label(node.attrs.agent, node.attrs.at);
      const logo = document.createElement('span');
      logo.className = 'callout-logo';
      logo.contentEditable = 'false';
      logo.innerHTML = agentLogo(node.attrs.agent);
      const body = document.createElement('div');
      body.className = 'callout-body';
      dom.append(logo, body);
      return {
        dom, contentDOM: body,
        update(next) {
          if (next.type !== node.type || next.attrs.agent !== node.attrs.agent) return false;
          dom.title = label(next.attrs.agent, next.attrs.at);
          return true;
        },
      };
    };
  },
  addStorage() {
    return {
      markdown: {
        serialize(state, node) {
          state.write(`::: agent ${cleanAgent(node.attrs.agent)}${node.attrs.at ? ' ' + cleanTime(node.attrs.at) : ''}\n`);
          state.renderContent(node);
          state.flushClose(1);
          state.write(':::');
          state.closeBlock(node);
        },
        parse: {
          setup(md) {
            md.use(container, 'agent', {
              validate: params => /^agent(\s|$)/.test(params.trim()),
              render(tokens, idx) {
                if (tokens[idx].nesting !== 1) return '</div>\n';
                const [, agent, at] = tokens[idx].info.trim().split(/\s+/);
                return `<div data-type="agent-callout" data-agent="${esc(cleanAgent(agent))}" data-at="${esc(cleanTime(at))}">\n`;
              },
            });
          },
        },
      },
    };
  },
});

// Your own callout: a tinted box with an emoji, for notes that should stand out.
//   ::: callout 💡
//   Text
//   :::
// Click the emoji to change it.
export const CALLOUT_EMOJI = ['💡', '📌', '⚠️', '✅', '🔥', '❓', '🦆'];
const cleanEmoji = e => {
  const s = String(e || '').trim();
  return s && s.length <= 8 && !/[\s<>"&:]/.test(s) ? s : '💡';
};
export const UserCallout = Node.create({
  name: 'userCallout',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes() { return { emoji: { default: '💡' } }; },
  parseHTML() {
    return [{ tag: 'div[data-type="callout"]', priority: 1000, getAttrs: el => ({ emoji: cleanEmoji(el.getAttribute('data-emoji')) }) }];
  },
  renderHTML({ node }) { return ['div', { 'data-type': 'callout', 'data-emoji': node.attrs.emoji }, 0]; },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('div');
      dom.className = 'callout user-callout';
      const icon = document.createElement('button');
      icon.type = 'button';
      icon.className = 'callout-emoji';
      icon.contentEditable = 'false';
      icon.title = 'Change the emoji';
      icon.textContent = node.attrs.emoji;
      icon.addEventListener('mousedown', e => e.preventDefault());
      icon.addEventListener('click', () => {
        if (!editor.isEditable) return;
        const cur = editor.state.doc.nodeAt(getPos());
        const i = CALLOUT_EMOJI.indexOf(cur.attrs.emoji);
        editor.view.dispatch(editor.state.tr.setNodeMarkup(getPos(), undefined, { emoji: CALLOUT_EMOJI[(i + 1) % CALLOUT_EMOJI.length] }));
      });
      const body = document.createElement('div');
      body.className = 'callout-body';
      dom.append(icon, body);
      return {
        dom, contentDOM: body,
        update(next) { if (next.type !== node.type) return false; icon.textContent = next.attrs.emoji; return true; },
        ignoreMutation: m => icon.contains(m.target),
      };
    };
  },
  addCommands() {
    return {
      // Wrap the current block(s) in a callout, or take them out of one.
      toggleCallout: () => ({ editor, commands }) => (editor.isActive(this.name) ? commands.lift(this.name) : commands.wrapIn(this.name)),
    };
  },
  addStorage() {
    return {
      markdown: {
        serialize(state, node) {
          state.write(`::: callout ${cleanEmoji(node.attrs.emoji)}\n`);
          state.renderContent(node);
          state.flushClose(1);
          state.write(':::');
          state.closeBlock(node);
        },
        parse: {
          setup(md) {
            if (md.__notesCallout) return;
            md.__notesCallout = true;
            md.use(container, 'callout', {
              validate: params => /^callout(\s|$)/.test(params.trim()),
              render(tokens, idx) {
                if (tokens[idx].nesting !== 1) return '</div>\n';
                const emoji = tokens[idx].info.trim().split(/\s+/)[1];
                return `<div data-type="callout" data-emoji="${esc(cleanEmoji(emoji))}">\n`;
              },
            });
          },
        },
      },
    };
  },
});
