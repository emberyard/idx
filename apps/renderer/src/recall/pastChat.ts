import { create } from 'zustand';
import { RECALL, RECALL_CLI_NAMES, type RecallCliId } from '#config';

/** ticket 920: the past chat open in the reader (one at a time, app-wide), with the words that found it (highlighted there). */
export const usePastChat = create<{ open: { id: string; seq: number; query: string } | null }>(() => ({ open: null }));
export const openPastChat = (id: string, seq: number, query = ''): void => { usePastChat.setState({ open: { id, seq, query } }); };
export const closePastChat = (): void => { usePastChat.setState({ open: null }); };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** "3 Sep" this year, "3 Sep 2025" otherwise; '' for no time. */
export function shortDate(ms: number, now: number = Date.now()): string {
  if (!ms) return '';
  const d = new Date(ms);
  const y = d.getFullYear();
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${y === new Date(now).getFullYear() ? '' : ` ${y}`}`;
}

/** The folder's last part ("fitness"), or the "no folder" word. */
export const folderName = (folder: string): string => folder.split('/').filter(Boolean).at(-1) ?? RECALL.copy.noFolder;

/** "Claude Code · fitness · 3 Sep": where a past chat came from, in one line. */
export const sourceLine = (cli: RecallCliId, folder: string, ms: number, now?: number): string =>
  [RECALL_CLI_NAMES[cli], folder ? folderName(folder) : '', shortDate(ms, now)].filter(Boolean).join(' · ');

/** The draft a hand-off puts in another chat's message box: a sourced header, then the text quoted line by line. Never sent by itself. */
export function quoteExcerpt(text: string, source: string, title: string): string {
  const body = text.trim().split('\n').map((l) => (l.trim() ? `> ${l}` : '>')).join('\n');
  return `${RECALL.copy.quotedHeader(`${source}, "${title}"`)}\n${body}\n`;
}

/** Every case-insensitive occurrence of the remembered words in a text, as [start, length] (for highlighting). */
export function wordMarks(text: string, words: readonly string[], perWord: number = Number.POSITIVE_INFINITY): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const low = text.toLowerCase();
  for (const w of words) {
    if (w.length < 2) continue;
    let n = 0;
    for (let i = low.indexOf(w); i !== -1 && n < perWord; i = low.indexOf(w, i + w.length), n++) out.push([i, w.length]);
  }
  out.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const m of out) {
    const last = merged.at(-1);
    if (last && m[0] <= last[0] + last[1]) last[1] = Math.max(last[1], m[0] + m[1] - last[0]);
    else merged.push([m[0], m[1]]);
  }
  return merged;
}

/**
 * The CLIs whose past chats can be opened as a chat here. Shared by the reader and the Projects page. ticket 1405: Codex too (ticket 1167 gave the host
 * `outside.open` for Codex: the chat resumes the thread by its id with `thread/resume`).
 */
export const OUTSIDE_OPENABLE: ReadonlySet<string> = new Set(['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'antigravity']);

/** What Resume does for one past chat (the reader's "Open as a chat here" follows the same rules). */
export type ResumePlan =
  | { kind: 'open-held'; sessionId: string; projectId: string }
  | { kind: 'import'; projectId: string }
  | { kind: 'add-and-import'; folder: string }
  | { kind: 'read-only'; why?: string }
  | { kind: 'none' };

const trimSlash = (p: string): string => (p.length > 1 ? p.replace(/\/+$/, '') : p);

/** Held by a chat here: open that chat. Codex: read-only. A folder that is a project: import there. A folder that is not: add it, then import. Else nothing. */
export function resumePlan(hit: { cli: RecallCliId; folder: string; held?: { sessionId: string; projectId: string } | undefined; account?: string | undefined }, projectByFolder: ReadonlyMap<string, string>): ResumePlan {
  if (hit.held) return { kind: 'open-held', sessionId: hit.held.sessionId, projectId: hit.held.projectId };
  if (!OUTSIDE_OPENABLE.has(hit.cli)) return { kind: 'read-only' };
  // ticket 1405: the import reads the default Claude folder; a chat in another account's folder is read here, not resumed by it.
  if (hit.account) return { kind: 'read-only', why: RECALL.page.otherAccountWhy(hit.account) };
  if (!hit.folder) return { kind: 'none' };
  const id = projectByFolder.get(trimSlash(hit.folder));
  return id ? { kind: 'import', projectId: id } : { kind: 'add-and-import', folder: hit.folder };
}

/** Folder path to project id for the listed (not archived) projects. */
export function projectsByFolder(projects: Readonly<Record<string, { id: string; path: string; archived?: boolean | undefined }>>): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of Object.values(projects)) if (!p.archived) out.set(trimSlash(p.path), p.id);
  return out;
}

/** ticket 1183: the age line of a past-chat row. A time the host does not have (`0`) is "not recorded", never an age counted from 1970. */
export function whenText(hit: { startedAt: number; updatedAt: number }, now: number, age: (ms: number) => string): string {
  const P = RECALL.page;
  if (hit.updatedAt > 0 && hit.startedAt > 0) return P.started(age(now - hit.startedAt), age(now - hit.updatedAt));
  if (hit.updatedAt > 0) return P.startedNone(age(now - hit.updatedAt));
  return P.timeNone;
}

/** ticket 1183: where a past chat was: its project, else its folder, else "Folder not recorded" (Cursor keeps no folder). */
export const whereText = (projectName: string | undefined, folder: string, short: (path: string) => string): string =>
  projectName ?? (folder ? short(folder) : RECALL.page.folderNone);

/**
 * ticket 1405: Resume / Open as a chat here in one click: the host adopts the chat (`outside.open`: the next send resumes it by the CLI's own id in its
 * folder) and it opens in front. When the host cannot (the Labs switch is off for that project, the store changed), the Started elsewhere
 * dialog opens on that chat instead, and says why.
 */
export async function continueHere(
  actions: { openOutsideChat(c: { projectId: string; cli: RecallCliId; nativeId: string }, o?: { quiet?: boolean }): Promise<boolean>; openImport(projectId: string | null, focus?: { cli: RecallCliId; nativeId: string }): void },
  projectId: string, cli: RecallCliId, nativeId: string,
): Promise<void> {
  if (await actions.openOutsideChat({ projectId, cli, nativeId }, { quiet: true })) return;
  actions.openImport(projectId, { cli, nativeId });
}

/**
 * ticket 1555: neighbours in one folder's list that begin with the same message (workers, retries) become one row with the rest behind it.
 * Pure over the hits the list already holds: same tool and the same first message (case and spacing ignored). A chat with no first
 * message is never folded, and only neighbours fold, so the newest-first order never changes.
 */
export function foldRepeats<T extends { cli: string; snippet: string; title: string; held?: unknown }>(hits: readonly T[]): Array<{ head: T; rest: T[] }> {
  const key = (h: T): string => `${h.cli}\u0000${(h.snippet || h.title).replace(/\s+/g, ' ').trim().toLowerCase()}`;
  const out: Array<{ head: T; rest: T[] }> = [];
  for (const h of hits) {
    const last = out.at(-1);
    if (last && (h.snippet || h.title).trim() !== '' && key(last.head) === key(h)) last.rest.push(h);
    else out.push({ head: h, rest: [] });
  }
  return out;
}
