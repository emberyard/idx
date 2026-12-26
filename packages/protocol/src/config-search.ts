/**
 * Search across every chat, and the per-project outputs library.
 * One new file (not config.ts) so parallel work does not collide. Browser-safe: no node built-ins.
 */
import { DAY_MS, SEARCH } from './config.js';

/** A chat that is not held by a project still needs a project id on a hit. This one matches no project. */
export const LIBRARY_NO_PROJECT = '00000000-0000-4000-8000-000000000000';

export const LIBRARY_DATE_PRESETS = ['any', 'today', '7', '30'] as const;
export type LibraryDatePreset = (typeof LIBRARY_DATE_PRESETS)[number];

/** Start of the window for a date preset. `any` is no bound. */
export function libraryDateSince(preset: LibraryDatePreset, now: number): number | undefined {
  if (preset === 'any') return undefined;
  if (preset === 'today') {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  return now - (preset === '7' ? 7 : 30) * DAY_MS;
}

export interface LibraryParsed {
  /** The words to find, with every prefix taken off. */
  text: string;
  /** `in:<project name>` (all must match). */
  projects: string[];
  /** `agent:` or `cli:` (any may match). */
  agents: string[];
  /** `account:<name>`, still unresolved. */
  account: string | undefined;
  since: number | undefined;
  until: number | undefined;
  hasFiles: boolean;
  needsYou: boolean;
}

const PREFIX = /(?:^|\s)(in|cli|agent|account|since|until|has|needs):(?:"([^"]*)"|(\S*))/gi;

function dayStart(v: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const t = new Date(`${v}T00:00:00`).getTime();
  return Number.isNaN(t) ? undefined : t;
}

function dayEnd(v: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const t = new Date(`${v}T23:59:59.999`).getTime();
  return Number.isNaN(t) ? undefined : t;
}

/**
 * Prefixes on top of the words: `in:`, `agent:` (and `cli:`), `account:`, `since:YYYY-MM-DD`, `until:YYYY-MM-DD`,
 * `has:files`, `needs:you`. A bad date is dropped, not searched as a word. Explicit RPC fields win over these.
 */
export function parseLibraryQuery(raw: string): LibraryParsed {
  const projects: string[] = [];
  const agents: string[] = [];
  let account: string | undefined;
  let since: number | undefined;
  let until: number | undefined;
  let hasFiles = false;
  let needsYou = false;
  const text = raw.replace(PREFIX, (_m, key: string, quoted: string | undefined, bare: string | undefined) => {
    const v = (quoted ?? bare ?? '').trim();
    const k = key.toLowerCase();
    if (k === 'in' && v) projects.push(v.toLowerCase());
    else if ((k === 'cli' || k === 'agent') && v) agents.push(v.toLowerCase());
    else if (k === 'account' && v) account = v.toLowerCase();
    else if (k === 'since') since = dayStart(v);
    else if (k === 'until') until = dayEnd(v);
    else if (k === 'has' && v.toLowerCase() === 'files') hasFiles = true;
    else if (k === 'needs' && v.toLowerCase() === 'you') needsYou = true;
    return ' ';
  }).replace(/\s+/g, ' ').trim();
  return { text, projects, agents, account, since, until, hasFiles, needsYou };
}

export const LIBRARY = {
  noProject: LIBRARY_NO_PROJECT,
  /** How long a burst of new chat text waits before the past-chats index reads the new bytes. */
  pokeMs: 1_500,
  lines: {
    /** Characters of the message before and the message after, each on one line. */
    contextChars: 80,
    snippetTokens: 16,
  },
  /** Kept memory rows scanned for a query (newest first). */
  memoryScan: 400,
  copy: {
    outputsCommand: 'Outputs',
    memoryTag: 'Memory',
    outputTag: 'Output',
    anyAccount: 'Any account',
    anyTime: 'Any time',
    hasFiles: 'Has files',
    dates: { any: 'Any time', today: 'Today', '7': 'Last 7 days', '30': 'Last 30 days' } as Record<LibraryDatePreset, string>,
    matches: 'Matches',
    noMatches: 'No matches.',
    /** Shown when Needs you, an account, or Has files is on: those only exist for chats kept here. */
    filtersPast: 'Needs you, account and files only apply to chats in this app.',
    indexOff: 'Past chats are not indexed, so only chats in this app are searched.',
    recallBuilding: 'Past chats are still being indexed. Older ones may not show yet.',
    memoryMissing: 'That note is not in a project.',
    openedElsewhere: 'That project is open in another window. The text is on the clipboard — paste it into the new chat.',
  },
} as const;

export const OUTPUT_KINDS = ['image', 'markdown', 'html', 'pdf', 'document'] as const;
export type OutputKind = (typeof OUTPUT_KINDS)[number];

const IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg']);
const MARKDOWN = new Set(['md', 'mdx']);
const HTML = new Set(['html', 'htm']);
const PDF = new Set(['pdf']);
const DOC = new Set(['txt', 'csv', 'doc', 'docx', 'rtf']);

/** Kind from the file name, or null when this is not an output (code edits are not outputs). */
export function outputKind(name: string): OutputKind | null {
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
  if (IMAGE.has(ext)) return 'image';
  if (MARKDOWN.has(ext)) return 'markdown';
  if (HTML.has(ext)) return 'html';
  if (PDF.has(ext)) return 'pdf';
  return DOC.has(ext) ? 'document' : null;
}

export function outputMime(name: string, kind: OutputKind): string {
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
  if (kind === 'pdf') return 'application/pdf';
  if (kind === 'html') return 'text/html';
  if (ext === 'svg') return 'image/svg+xml';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'png') return 'image/png';
  return 'application/octet-stream';
}

/** The draft placed in a new chat. Nothing is sent. */
export function outputContinueText(name: string, path: string, excerpt: string): string {
  const body = excerpt.trim();
  return body ? `Continue from this file: ${name}\n\n${path}\n\n${body}` : `Continue from this file: ${name}\n\n${path}`;
}

export const OUTPUTS = {
  /** Bytes. A larger file is skipped, with a note in the log, and the chat is not failed. */
  maxBytes: 20 * 1024 * 1024,
  /** Bytes of an image or PDF inlined for preview. Larger ones say to open the file. */
  previewBytes: 4 * 1024 * 1024,
  /** Characters of text kept so search can find the file after the original is gone. */
  excerptChars: 2_000,
  /** ticket 1962: how long a burst of copied files is gathered before open pages are told once. */
  changedAfterMs: 500,
  continueExcerpt: 1_200,
  /** Characters of a text file shown on the page; a longer one says it is cut. */
  previewChars: 400_000,
  /** Rows on the page. */
  listLimit: 500,
  /** Recent file-write rows read once at start, so files from earlier chats show up. */
  backfillMessages: 400,
  backfillDelayMs: 30_000,
  /** ticket 1905: rows looked at per slice (a pause between slices), and the settings row that says how far the last look got: only newer rows are read at a start. */
  backfillSliceRows: 8_000,
  backfillPauseMs: 15,
  backfillKey: 'outputs.backfilledRow',
  dirName: 'outputs',
  kindLabel: { image: 'Pictures', markdown: 'Markdown', html: 'Pages', pdf: 'PDF', document: 'Documents' } as Record<OutputKind, string>,
  copy: {
    command: 'Outputs',
    title: 'Outputs',
    /** ticket 1933: the page's own search box. */
    search: 'Find a file by name, chat or words in it',
    noMatch: 'No file has those words',
    allProjects: 'Every project',
    byChat: 'By chat',
    byType: 'By type',
    empty: 'No files from chats yet',
    hint: 'Reports, pictures, pages and documents a chat writes show up here. They stay even if the working copy is removed.',
    loading: 'Loading outputs…',
    failed: "Outputs didn't load",
    tryAgain: 'Try again',
    open: 'Open',
    goToChat: 'Go to chat',
    cut: 'Only the start is shown. Open the file to read all of it.',
    reveal: 'Reveal in Finder',
    continue: 'Continue from this in a new chat',
    sourceGone: 'The original is gone. This is the copy kept by the app.',
    missing: 'That file is not here any more.',
    refusedOpen: 'This file is not opened: it is a program or a link to one. Show it in Finder instead.',
    tooBig: 'This file is too large to preview. Open it instead.',
    previewFailed: 'This file could not be previewed.',
    noProject: 'This file is not in a project, so a new chat cannot start from it.',
    chatGone: 'Chat',
  },
} as const;

/** The same word rule as chat search, so a query too short to send never reaches the index. */
export const LIBRARY_MIN_CHARS = SEARCH.minQueryChars;
