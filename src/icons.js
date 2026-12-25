// Picks a line icon (Lucide, ISC licence) for a note or folder from words in its title.
// Bundled into public/icons.js by `npm run bundle`.
import {
  FileText, Folder, ShoppingBag, ShoppingBasket, Gift, Lightbulb, ListTodo, Briefcase, Kanban,
  MessagesSquare, Plane, ChefHat, Utensils, BookOpen, NotebookPen, Wallet, PiggyBank, Dumbbell,
  HeartPulse, Music, Clapperboard, Code, House, Sparkles, Target, CalendarDays, Bookmark,
  GraduationCap, Camera, Palette, Car, PawPrint, Sprout, Quote, PenLine, Archive, Microscope,
  Cake, Languages, Mic, Gamepad2, Coffee, Wine, Trophy, Rocket, Mail, Users, Presentation,
  ChartLine, Scale, Shirt, Baby, Map, Hammer, Brain, Bike, Mountain, Globe, Newspaper, Receipt,
  Building2, Plus, FolderPlus, Pencil, Trash2, ArrowRightLeft, ChevronLeft, Ellipsis, WandSparkles, Type, History, RotateCcw, X, Search, ChevronDown, Download, Upload, SquarePen,
  Library, Inbox, CornerDownLeft, ChevronRight, FilePlus2, FolderInput,
  MessageSquare, ListChecks, CircleCheck, Medal, Link2, Bug, LayoutDashboard, RefreshCw, Tag, Hash, ArrowUp, Timer, LockKeyhole, Settings2, LayoutGrid, Pin, PinOff, FileSpreadsheet, Maximize2,
} from 'lucide';
import * as SET from './icon-set.js';

// First match wins, so more specific words come first.
const RULES = [
  [/\b(grocer(y|ies)|supermarket|pantry)\b/, ShoppingBasket],
  [/\b(gifts?|presents?|christmas|birthday list)\b/, Gift],
  [/\b(shop(ping)?|wish ?lists?|buy|to buy|cart|store|haul|deals?|outfits?)\b/, ShoppingBag],
  [/\b(clothes|clothing|wardrobe|fashion|style)\b/, Shirt],
  [/\b(ideas?|brainstorm(ing)?|thoughts?|shower thoughts)\b/, Lightbulb],
  [/\b(to-?dos?|tasks?|checklists?|chores|errands)\b/, ListTodo],
  [/\b(meetings?|standups?|1[:-]1s?|one on ones?|sync|calls?|agenda)\b/, MessagesSquare],
  [/\b(projects?|roadmaps?|sprints?|backlog|kanban)\b/, Kanban],
  [/\b(interviews?|hiring|candidates?|team|people|contacts?|network(ing)?)\b/, Users],
  [/\b(startups?|launch(es)?|ship(ping)?|okrs?)\b/, Rocket],
  [/\b(work|jobs?|office|career|clients?|business)\b/, Briefcase],
  [/\b(company|companies|org)\b/, Building2],
  [/\b(trips?|travel(s|ling)?|vacations?|holidays?|flights?|itinerar(y|ies))\b/, Plane],
  [/\b(maps?|places|neighbou?rhoods?|cities)\b/, Map],
  [/\b(hik(e|es|ing)|mountains?|climb(ing)?|ski(ing)?)\b/, Mountain],
  [/\b(camp(ing)?|outdoors?)\b/, Mountain],
  [/\b(recipes?|cook(ing)?|bak(e|ing)|meal ?prep|meals?)\b/, ChefHat],
  [/\b(restaurants?|food|eat(s|ing)?|dinners?|lunch(es)?|brunch)\b/, Utensils],
  [/\b(coffee|cafes?|caf[ée]s?)\b/, Coffee],
  [/\b(wines?|cocktails?|drinks?|bars?)\b/, Wine],
  [/\b(books?|reading|read|library|novels?)\b/, BookOpen],
  [/\b(journal(ing)?|diary|daily|log|reflections?|gratitude)\b/, NotebookPen],
  [/\b(writ(e|ing)|drafts?|blog|essays?|posts?|poems?|poetry|stor(y|ies))\b/, PenLine],
  [/\b(quotes?|sayings?)\b/, Quote],
  [/\b(budgets?|savings?|save money)\b/, PiggyBank],
  [/\b(receipts?|invoices?|bills?|expenses?|subscriptions?)\b/, Receipt],
  [/\b(financ(e|es|ial)|money|invest(ing|ments?)?|stocks?|tax(es)?|bank(ing)?|crypto)\b/, Wallet],
  [/\b(workouts?|gym|fitness|exercise|training|lifting|run(s|ning)?)\b/, Dumbbell],
  [/\b(cycl(e|ing)|bik(e|es|ing))\b/, Bike],
  [/\b(health|doctors?|medical|meds|medications?|symptoms?|therapy|sleep)\b/, HeartPulse],
  [/\b(mind|mental|meditation|psychology|learnings?)\b/, Brain],
  [/\b(music|songs?|playlists?|albums?|guitar|piano|lyrics)\b/, Music],
  [/\b(podcasts?|episodes?|interview notes)\b/, Mic],
  [/\b(movies?|films?|tv|shows?|series|watch ?list|to watch|anime)\b/, Clapperboard],
  [/\b(games?|gaming)\b/, Gamepad2],
  [/\b(sports?|football|soccer|basketball|tennis|cricket|golf)\b/, Trophy],
  [/\b(code|coding|dev|engineering|programming|bugs?|apis?|scripts?|snippets?)\b/, Code],
  [/\b(home|house|apartment|flat|rent|moving|furniture|decor)\b/, House],
  [/\b(diy|repairs?|fix(es)?|tools?|renovation)\b/, Hammer],
  [/\b(garden(ing)?|plants?|flowers?)\b/, Sprout],
  [/\b(pets?|dogs?|cats?|puppy|kitten)\b/, PawPrint],
  [/\b(kids?|baby|babies|parenting|family)\b/, Baby],
  [/\b(cars?|driving|vehicles?)\b/, Car],
  [/\b(welcome|start here|readme|hello|getting started|intro)\b/, Sparkles],
  [/\b(goals?|plans?|planning|resolutions?|objectives?|vision)\b/, Target],
  [/\b(calendar|schedule|events?|weekly|week|monthly|agenda)\b/, CalendarDays],
  [/\b(links?|bookmarks?|resources?|reading list|references?)\b/, Bookmark],
  [/\b(learn(ing)?|study|studies|courses?|class(es)?|school|university|college|exams?|lectures?)\b/, GraduationCap],
  [/\b(languages?|spanish|french|german|japanese|hindi|italian|vocab(ulary)?)\b/, Languages],
  [/\b(photos?|photography|camera|pictures?)\b/, Camera],
  [/\b(design|ui|ux|art|inspiration|mood ?boards?|colou?rs?|branding)\b/, Palette],
  [/\b(research|experiments?|science|papers?)\b/, Microscope],
  [/\b(party|parties|birthdays?|celebrations?|wedding)\b/, Cake],
  [/\b(emails?|newsletters?|letters?|inbox)\b/, Mail],
  [/\b(news|articles?)\b/, Newspaper],
  [/\b(presentations?|decks?|slides|talks?|pitch(es)?)\b/, Presentation],
  [/\b(analytics|metrics|data|reports?|kpis?|dashboards?|stats)\b/, ChartLine],
  [/\b(legal|contracts?|law|agreements?)\b/, Scale],
  [/\b(world|countries|international|global)\b/, Globe],
  [/\b(archive[sd]?|old|past)\b/, Archive],
];

const UI = { plus: Plus, folderPlus: FolderPlus, pencil: Pencil, trash: Trash2, move: ArrowRightLeft,
  back: ChevronLeft, more: Ellipsis, wand: WandSparkles, type: Type, history: History, restore: RotateCcw, close: X,
  search: Search, sparkle: Sparkles, chevron: ChevronDown, download: Download, upload: Upload, newPage: SquarePen,
  section: Library, inbox: Inbox, enter: CornerDownLeft, right: ChevronRight, filePlus: FilePlus2, folderInput: FolderInput,
  home: House, calendar: CalendarDays, comment: MessageSquare, tasks: ListChecks, check: CircleCheck, medal: Medal, link: Link2, bug: Bug, idea: Lightbulb, dash: LayoutDashboard, refresh: RefreshCw, tag: Tag, hash: Hash, newspaper: Newspaper, send: ArrowUp, timer: Timer, lock: LockKeyhole, settings: Settings2, grid: LayoutGrid, pin: Pin, unpin: PinOff, csv: FileSpreadsheet, expand: Maximize2 };

function build(node, size, strokeWidth) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  const attrs = { xmlns: NS, width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': strokeWidth, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' };
  for (const k in attrs) svg.setAttribute(k, attrs[k]);
  for (const [tag, a] of node) {
    const child = document.createElementNS(NS, tag);
    for (const k in a) child.setAttribute(k, a[k]);
    svg.appendChild(child);
  }
  return svg;
}

function pick(type, title) {
  const t = ' ' + String(title || '').toLowerCase().replace(/[_./]+/g, ' ') + ' ';
  for (const [re, icon] of RULES) if (re.test(t)) return icon;
  return type === 'folder' ? Folder : FileText;
}

// Lucide's PascalCase name -> "kebab-case" label for searching ("ChefHat" -> "chef hat").
const words = n => n.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/(\d+)$/, '').toLowerCase().trim();

window.NotesIcons = {
  // A curated icon by its Lucide name (chosen by the AI or by hand), or null if it isn't in the set.
  byName(name, size = 16, strokeWidth = 1.75) { return SET[name] ? build(SET[name], size, strokeWidth) : null; },
  names: Object.keys(SET).map(name => ({ name, words: words(name) })),
  // Icon for a note or folder, chosen from its title.
  forItem(type, title, size = 16, strokeWidth = 1.75) { return build(pick(type, title), size, strokeWidth); },
  // Small interface icons (plus, pencil, trash, …).
  ui(name, size = 15, strokeWidth = 1.75) { return build(UI[name], size, strokeWidth); },
};
