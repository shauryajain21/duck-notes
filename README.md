# 🦆 Duck Notes

A personal notes app you host yourself: a calm, Notion-style editor, a ⌘K command palette, a calendar, comments and tasks you can hand to AI agents, and a native Mac app. Your notes live in your own Postgres database, behind one password.

## What it does

- **Write like Notion.** Markdown as you type, a `/` menu for blocks (headings, to-dos, toggles, callouts, subpages), images, a selection toolbar, red text (⌥⌘R) for what matters, grey text (⌥⌘G) for what doesn't, arrow lists (type `->` at the start of a line) and space-themed highlights (galaxy, sun, Mars, asteroid).
- **Find anything with ⌘K.** Searches titles, the text inside pages, sections and actions, and forgives typos. Delete a highlighted page with ⌘⌫ (or its trash icon), with Undo. **⌘N** asks for a section, then a folder or a page in it (to make a subpage).
- **Organise** pages in sections and folders, with subpages inside pages. On Home ▸ Pages, click a section and the screen slides to its folders and pages, with New page and New folder buttons; recent pages sit below the sections.
- **Plan on a calendar.** Give a page a day or a range of days by dragging across the month view.
- **Prioritise with medals.** Turn on medal mode (⌥⌘P) and click lines in order: gold 1, silver 2, bronze 3…
- **Dashboards.** Live boards for Shopping (wishlist and purchases by category), Money (daily spending, income, balances) and People (who you talk to, who to catch up with), plus custom ones with your own fields. Claude keeps them up to date from your connected accounts, on their schedule or when you press Refresh (a scheduled Claude task picks up the due ones each hour); syncs never duplicate. Network keeps your people by tier: confirm or merge what agents suggest, edit anyone in a side panel, and log a coffee or call in two clicks (`/` searches, `N` adds, `Esc` closes).
- **Comment and assign.** Comment on any text, or assign it as a task to Claude or another agent. Each agent gets a board with status, updates and notes; every card shows when it was assigned and last moved, and tasks stuck for 7 days drop into a Too late column.
- **Tags.** Tag pages under their title (#work, #linkedin); type `#` in ⌘K to browse a tag.
- **AI-drawn page icons.** Click a page's icon and choose Draw with AI: OpenAI draws one small picture that sums up the page (needs `OPENAI_API_KEY`: `zsh scripts/set-ai-key.sh openai`).
- **Links as chips.** Links show the site's logo and a short name; a pasted link becomes the page's title. Double-click a link to have Claude fetch a summary, key points or notes under it. Shopping links still become product cards.
- **Split view** (⌘\\ or ⌘K). Open a second page beside the one you're on, edit both, swap sides. ⌥-click any page (sidebar, Home, subpage, ⌘K result) or press ⌥↵ in ⌘K to open it beside.
- **Daily intention.** The first open of the day asks for one line on what today is for; it sits at the top of Home, you check in each evening, and streaks build up. The daily brief and agents can read it.
- **Claude on the page.** Reformat restructures a page so it reads clearly (keeps every fact). Select text and press the chart button to get a timeline, bar chart or flow drawn from it.
- **Drag to select.** Drag from the page margin across blocks to select them all, then use the toolbar or ⌫.
- **Move blocks.** Hover a block and drag the ⋮⋮ grip in the margin to move it (or every selected block) anywhere on the page, including into, out of and within callouts; the page scrolls when you drag near its top or bottom.
- **Upcoming.** Home lists today's and tomorrow's Google Calendar events and dated pages (the rest of the week folds behind a toggle); type an event in plain English and Claude adds it to Google Calendar within the hour. Times follow your time zone (Settings ▸ Daily); when you travel, Home asks whether to switch.
- **Focus.** The timer button starts a 25-minute focus on a page; leaving asks if it's needed or a distraction. Or lock a page for 15–60 minutes.
- **Scratchpad** (⌘J or ⌘K). Jot a task or thought with a deadline or "someday"; Claude files it into the right section.
- **Ask an agent inline.** Type `@` to mention Claude, Quack, Instinct or Grok, finish the line and press Enter: it becomes their task. Claude and Quack pick tasks up on their own; Instinct and Grok only when connected over MCP.
- **Shortcuts.** ⌘[ / ⌘] back and forward, ⌃Tab recent pages, ⌘⇧C (or ⌃⌘C) copy page link, ⌘R red text, `:` for emoji.
- **Daily brief.** Each morning a Claude Code task writes a page tagged #brief with what matters today (Slack, email, calendar, meetings), with a callout on what you spent yesterday from the Money dashboard; it shows at the top of Home.
- **Claude works on tasks right away.** With the Mac helper installed, assigning text to Claude (or replying to its task) starts a Claude Code run within seconds, on your Claude plan. It can read (never change) your Slack, Gmail, Calendar, Drive, Notion, Attio, Linkup and meeting notes from Claude Meetings and Wispr Flow.
- **Quack, the built-in agent.** Assign a task to Quack and it works on it from the server, even with your Mac off: web search, reading pages, running code, writing under the line (needs `OPENAI_API_KEY`).
- **Memory.** Agents read a Memory page before every task and add lasting facts they learn about you (preferences, people, projects). It's an ordinary page you can edit: ⌘K "Memory".
- **Work with Claude over MCP.** Claude can read, write, comment, plan and work on its tasks through a built-in MCP connector, within short, readable writing limits. What it adds is marked with its logo.
- **Stay safe.** Every edit is kept in version history, deleted pages can be brought back, and empty pages or pages you haven't opened in a week get a gentle clean-up reminder. Swipe through them one card at a time: left deletes, right keeps (or ← / →).
- **Extras:** shopping links become product cards, Fix writing corrects typos with AI, and a bug button logs bugs and feature ideas to a running list.

## Get the Mac app

Download **Duck-Notes-mac.zip** from the [latest release](../../releases/latest), unzip it, and drag **Duck Notes** into Applications.

The app isn't notarised by Apple, so the first time you open it macOS will say it can't be checked. Open **System Settings ▸ Privacy & Security**, scroll down and click **Open Anyway**. Or run this once in Terminal:

```bash
xattr -dr com.apple.quarantine "/Applications/Duck Notes.app"
```

On first launch it asks for your server's address (for example `https://your-notes.up.railway.app`), then your password, which it keeps in the Keychain. Change the address any time under **Duck Notes ▸ Server Address…**.

To build it yourself instead (needs only the Xcode Command Line Tools):

```bash
zsh mac/build.sh --install
```

## Get the iPhone app

Duck Notes works as a full-screen iOS web app (PWA) with a matching Home Screen icon and a keyboard formatting toolbar — no Xcode or App Store needed:

1. Open your server URL in **Safari** on your iPhone.
2. Tap **Share** (square with an up arrow) → **Add to Home Screen** → **Add**.
3. Open **Duck Notes** from your Home Screen and sign in once (stays signed in for a year and updates automatically on every deploy).

## Run your own server

You need Node 22 and a Postgres database. The app creates its tables on first start.

**On Railway** (what this was built on):

1. Create a project with a **Postgres** database and an empty service called `notes-app`.
2. In the service's variables set `DATABASE_URL` (reference the Postgres one) and `APP_PASSWORD`. Optionally set `ANTHROPIC_API_KEY` (Fix writing, Reformat, charts, suggested goals, scratchpad sorting, link fetch, typed events) and `OPENAI_API_KEY` (Quack and drawn page icons).
3. Deploy from this folder with `railway up --service notes-app`, then generate a public domain for the service.

**Anywhere else:**

```bash
npm install
cp .env.example .env   # then fill it in
set -a; source .env; set +a
npm start
```

Every setting is described in [.env.example](.env.example).

## Connect Claude (MCP)

```bash
zsh scripts/setup-mcp.sh --claude-code
```

This creates a secret connector URL, stores it on Railway, copies it to your clipboard without printing it, and adds it to Claude Code as `notes`. To use it on claude.ai instead, paste the URL under **Settings ▸ Connectors ▸ Add custom connector**. Running the script again replaces the URL and cuts off the old one. If you don't host on Railway, set `MCP_TOKEN` yourself and use `https://<your server>/mcp/<token>`.

**Other agents.** Give each agent its own link so its tasks, updates and dashboard are its own:

```bash
zsh scripts/agent-link.sh instinct   # or claude, chatgpt, gemini
```

It copies `https://<your server>/mcp/<token>/<agent>` to your clipboard. Agents connecting without one are recognised by the name their software reports.

**Instant Claude on your Mac.** To have tasks you assign to Claude start straight away, in Claude Code (your Claude plan, not an API key):

```bash
zsh scripts/install-claude-worker.sh   # --uninstall to remove
```

A small login item checks Claude's queue every 5 seconds. When you assign a task or reply to one, it runs `claude -p` on it with the notes connector, web search and web fetch, and Claude posts its answer on the task. Tasks added by other agents don't start it. It needs `claude` signed in (`claude auth login`) and the `notes` connector added to Claude Code, and it runs while your Mac is awake. Log: `~/Library/Logs/duck-notes-claude-worker.log`.

## Develop

The editor (TipTap) and icons are bundled from `src/` into `public/` with esbuild:

```bash
npm run bundle
```

| Path | What it is |
| --- | --- |
| `server.js` | Express server: sign-in, notes storage with sync and merging, link previews, Fix writing |
| `auth.js` | Sign-in page and year-long session cookie |
| `mcp.js` | The MCP connector: notes, calendar, comments and tasks tools |
| `versions.js` | Version history and deleted pages |
| `dashboards.js` | Dashboards: storage, API, schedules, starter templates |
| `quack.js` | Quack, the built-in agent (OpenAI Agents SDK), which works on its tasks from the server |
| `assist.js` | Claude helpers: suggested goals, evening check-in, Reformat, charts, typed events |
| `scratch.js`, `links.js`, `preview.js` | Scratchpad sorting, link fetch-more, link previews and product cards |
| `pageicons.js`, `iconpick.js`, `fix.js` | Drawn page icons, automatic icons, Fix writing |
| `scripts/` | Mac helper for Claude tasks (`claude-worker.js`), connector and key setup, icon generators |
| `public/index.html` | The whole web app (one page) |
| `src/` | Editor extensions: formatting, callouts, subpages, comments, highlights, medals |
| `mac/` | The native Mac app (Swift, AppKit + WebKit) |

## Licence

[MIT](LICENSE)
