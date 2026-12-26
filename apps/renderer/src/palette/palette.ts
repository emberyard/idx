import { DAY_MS, PALETTE_MATCH, PALETTE_VIEW, type PaletteKind, RENDERER } from '#config';
import { FRECENCY } from '@idx/protocol/config-frecency';
import type { ComponentType, ReactNode } from 'react';
import { titleHas } from '../browse/allChats';
import { fuzzyScore } from '../lib/fuzzy';

export interface PaletteItem {
  id: string;
  group: 'Projects' | 'Chats' | 'Settings' | 'From terminal' | 'Commands' | 'Messages' | 'Past chats' | 'Archive';
  /** ticket 935: the heading the row is drawn under when it is not the group's own name (a chat under "Chats in billing-api"). */
  heading?: string;
  label: string;
  hint?: string;
  /** ticket 935: right-aligned and the same on every row of a kind: a chat's age (the sidebar's form), a setting's current value. */
  meta?: ReactNode;
  /** ticket 631: more text a query matches that is not shown (a project's full folder path). */
  match?: string;
  keys?: string;
  recency: number;
  running: boolean;
  run: () => void;
  /** ticket 76: ⌘↵ opens the result in a new window (projects and chats). */
  runNewWindow?: () => void;
  /** ticket 182: pinned rows come first in their group (the quick switcher). */
  pinned?: boolean;
  /** ticket 1183 UX-26: the quick switcher lists the project in front first (then by last use). Set only there. */
  current?: boolean;
  /** ticket 174: shown as a tag after the label (an archived item says so). */
  tag?: string;
  /** ticket 165: ⌥↵ brings the result here (a project open in another window MOVES into this one). */
  runBringHere?: () => void;
  /** ticket 217: ⇧↵ opens a chat of the project in front in a new column beside the one in focus. */
  runInColumn?: () => void;
  /** ticket 529: dimmed: it stays in the list, `hint` says why, and choosing it does nothing. */
  disabled?: boolean;
  /** ticket 700: [start, length] ranges of `label` shown as highlighted matches (a message hit's snippet). */
  marks?: ReadonlyArray<readonly [number, number]>;
  /** ticket 712: the chat a Chats row opens: its CLI mark follows the label (left out for the default CLI, like the sidebar). */
  sessionId?: string;
  /** A chat row's project, drawn in its own column (the same place on every row) and matched like the hint. */
  project?: string;
  /** A search hit's matching text, drawn on a second, quieter line under the row (only when the query matched message text). */
  snippet?: { text: string; marks?: ReadonlyArray<readonly [number, number]> };
  /** A chat's first message: hidden text that, when the query matched it and not the title, is shown as the row's second line. */
  said?: string;
  /** A project open as a tab: an empty box lists these first. */
  openTab?: boolean;
  /** A "Show N more" row: choosing it switches to this filter (the palette stays open). */
  more?: PaletteKind;
  /** ticket 539: the row's frecency score (Labs ▸ Frecency On); absent = no habit known, the usual order. */
  frecency?: number;
  /** ticket 935: a Settings row's section icon (as in the Settings sidebar). */
  settingIcon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  /** ticket 935: a score already worked out by the row's own matcher (Settings); ranked beside the rest on the same scale. */
  score?: number;
  /** ticket 1327: which chat a hit is in; consecutive hits with the same chat and the same text are one row (`mergeRepeats`). */
  chatKey?: string;
  /** ticket 1327: how many identical hits this row stands for (absent = one). */
  repeats?: number;
}
const GROUP_ORDER = { Projects: 0, Chats: 1, Settings: 2, 'From terminal': 3, Commands: 4, Messages: 5, 'Past chats': 6, Archive: 7 } as const;
const recencyBoost = (recency: number, now: number) => (recency > 0 ? Math.max(0, RENDERER.paletteRecencyMaxBoost - (now - recency) / DAY_MS) : 0);

/** ticket 539: what a habit adds to a typed match (small and capped: a better match still wins). */
export const frecencyBoost = (score: number | undefined): number => (score && score > 0 ? Math.min(FRECENCY.rank.maxBoost, FRECENCY.rank.perDoubling * Math.log2(1 + score)) : 0);

const words = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * ticket 935: how well `query` names `label`, on one scale for every ⌘K row (higher is better, null = not a match). The tiers, best first:
 * the whole label, the label's start, every word starting a word of the label, every word inside the label, every word starting a
 * word of the hint or hidden text; last, the letters in order in the label alone (abbreviations). The hint is never searched letter by letter:
 * "pricing" scattered across "Export everything to CSV in the background" is not a match.
 */
export function matchScore(query: string, label: string, extra = ''): number | null {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const T = PALETTE_MATCH.tier;
  const l = label.toLowerCase();
  const qs = words(q);
  if (qs.length === 0) return null;
  const lw = words(l);
  // Earlier and shorter labels win a tie inside a tier.
  const tie = (at: number) => -Math.min(T.tieRange, at * PALETTE_MATCH.positionWeight + l.length * PALETTE_MATCH.lengthWeight);
  if (l === q) return T.exact;
  if (l.startsWith(q)) return T.prefix + tie(0);
  if (qs.every((w) => lw.some((x) => x.startsWith(w)))) return T.wordStarts + tie(l.indexOf(qs[0]!));
  if (qs.every((w) => l.includes(w))) return T.inLabel + tie(l.indexOf(qs[0]!));
  // In the hint a word must start a word ("launch" is not found in "relaunch"; a folder path's parts are words).
  const e = extra.toLowerCase();
  const ew = words(e);
  if (e && qs.every((w) => l.includes(w) || ew.some((x) => x.startsWith(w)))) return T.inHint + tie(Math.max(0, e.indexOf(qs[0]!)));
  if (q.length < PALETTE_MATCH.fuzzyMinChars) return null;
  const f = fuzzyScore(q.replace(/\s+/g, ''), l.replace(/\s+/g, ''));
  return f !== null && f >= q.length * PALETTE_MATCH.fuzzyMinPerChar ? Math.min(T.inHint - 1, f) : null;
}

/**
 * Ranks ⌘K rows. With no query, rows come group by group (running first, then newest); `groupCaps` (ticket 76) bounds
 * each group so hundreds of projects or chats cannot crowd out the rest, and `limit` is not applied (the caps are). With
 * a query every row is scored (`matchScore`, or the row's own `score`) and cut to `limit`.
 */
export function rankPalette(items: readonly PaletteItem[], query: string, now: number, limit: number, groupCaps?: Partial<Record<PaletteItem['group'], number>>): PaletteItem[] {
  if (!query.trim()) {
    const sorted = [...items]
      .sort((a, b) => GROUP_ORDER[a.group] - GROUP_ORDER[b.group] || Number(b.pinned ?? false) - Number(a.pinned ?? false) || Number(b.openTab ?? false) - Number(a.openTab ?? false) || Number(b.current ?? false) - Number(a.current ?? false) || Number(b.running) - Number(a.running) || (b.frecency ?? 0) - (a.frecency ?? 0) || b.recency - a.recency);
    if (!groupCaps) return sorted.slice(0, limit);
    const seen = new Map<PaletteItem['group'], number>();
    return sorted.filter((i) => {
      const n = (seen.get(i.group) ?? 0) + 1;
      seen.set(i.group, n);
      return n <= (groupCaps[i.group] ?? limit);
    });
  }
  const scored = items
    .map((i) => { const shown = [i.hint, i.project].filter(Boolean).join(' '); return { i, s: i.score ?? matchScore(query, i.label, `${shown}${i.match ? ` ${i.match}` : ''}`), seen: i.score !== undefined || !i.match || i.group !== 'Chats' || matchScore(query, i.label, shown) !== null }; })
    .filter((x): x is { i: PaletteItem; s: number; seen: boolean } => x.s !== null);
  // ticket 1183 (R2-69): a row that matched only through hidden text (a chat's first prompt, a path) shows nothing the person typed. While any row matches in what
  // is drawn (label or hint), those are dropped; with none, the hidden hits stay so a search by hidden text still finds something.
  const kept = scored.some((x) => x.seen) ? scored.filter((x) => x.seen) : scored;
  return kept
    .map((x) => ({ i: x.i, s: x.s + (x.i.running ? 5 : 0) + (x.i.pinned ? 3 : 0) + recencyBoost(x.i.recency, now) + frecencyBoost(x.i.frecency) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => (x.i.marks || x.i.score !== undefined ? x.i : withMarks(x.i, query)));
}

/**
 * ticket 1183 (R2-69): the characters of `label` that `query` matched, as [start, length] ranges for `Marked`: each query word at the start of a label word, else
 * inside the label; failing that the letters in order (an abbreviation), merged into runs. Empty when the label itself does not show the query.
 */
export function matchRanges(query: string, label: string): Array<[number, number]> {
  const l = label.toLowerCase();
  const qs = words(query);
  if (qs.length === 0) return [];
  const out: Array<[number, number]> = [];
  for (const w of qs) {
    let at = -1;
    for (const m of l.matchAll(/[\p{L}\p{N}]+/gu)) if (m[0].startsWith(w)) { at = m.index!; break; }
    if (at < 0) at = l.indexOf(w);
    if (at < 0) { out.length = 0; break; }
    out.push([at, w.length]);
  }
  if (out.length === 0) {
    const q = query.toLowerCase().replace(/\s+/g, '');
    let ti = 0;
    for (const ch of q) {
      const i = l.indexOf(ch, ti);
      if (i < 0) return [];
      const last = out[out.length - 1];
      if (last && last[0] + last[1] === i) last[1] += 1; else out.push([i, 1]);
      ti = i + 1;
    }
  }
  return out.sort((a, b) => a[0] - b[0]);
}
const withMarks = (i: PaletteItem, query: string): PaletteItem => {
  const marks = matchRanges(query, i.label);
  if (marks.length > 0) return { ...i, marks };
  // the words were found in the chat's first message, not its title: that line is shown under the title, the words marked.
  if (i.said && !i.snippet) {
    const line = i.said.replace(/\s+/g, ' ').trim();
    const saidMarks = matchRanges(query, line).filter(([, n]) => n > 1);
    if (saidMarks.length > 0) return { ...i, snippet: { text: line, marks: saidMarks } };
  }
  return i;
};

const core = (s: string): string => s.trim().replace(/(\u2026|\.\.\.)$/, '').trim();
/** A group whose name on screen is not its id: chats an agent saved outside the app are "Outside", the word All chats uses (ticket 1954). */
export const GROUP_HEADINGS: Partial<Record<PaletteItem['group'], string>> = { 'From terminal': PALETTE_VIEW.copy.kinds.elsewhere, 'Past chats': PALETTE_VIEW.copy.kinds.elsewhere };
/** ticket 935: the heading a row is drawn under (its own `heading`, else its group's name on screen). */
export const headingOf = (i: Pick<PaletteItem, 'group' | 'heading'>): string => i.heading ?? GROUP_HEADINGS[i.group] ?? i.group;

/**
 * ticket 1327: a chat is one row in a group. Every hit in the same chat becomes the first hit's row, which says how many there are ("3 matches");
 * Enter opens the first place it matched. Rows without a `chatKey` (a memory, an output) are left as they are.
 */
export function oncePerChat<T extends Pick<PaletteItem, 'chatKey' | 'repeats'>>(rows: readonly T[]): T[] {
  const at = new Map<string, number>();
  const out: T[] = [];
  for (const r of rows) {
    const i = r.chatKey === undefined ? undefined : at.get(r.chatKey);
    if (i === undefined) { if (r.chatKey !== undefined) at.set(r.chatKey, out.length); out.push(r); }
    else out[i] = { ...out[i]!, repeats: (out[i]!.repeats ?? 1) + (r.repeats ?? 1) };
  }
  return out;
}

/**
 * ticket 1327: a chat already listed under Chats is not listed again under Messages. Its hits are counted on the chat's own row ("3 matches") and
 * the Messages rows for it are dropped; hits in chats that are not listed stay under Messages, one row per chat.
 */
export function foldHitsIntoChats(top: readonly PaletteItem[], hits: readonly PaletteItem[]): { top: PaletteItem[]; hits: PaletteItem[] } {
  const merged = oncePerChat(hits);
  const listed = new Set(top.filter((r) => r.group === 'Chats').map((r) => r.sessionId ? `session:${r.sessionId}` : r.id));
  const folded = new Map<string, PaletteItem>();
  const rest: PaletteItem[] = [];
  for (const h of merged) {
    if (h.chatKey && listed.has(h.chatKey)) folded.set(h.chatKey, h);
    else rest.push(h);
  }
  return {
    // The chat's row opens where its Messages row would have: the chat, at the first match.
    top: top.map((r) => { const h = r.group === 'Chats' ? folded.get(r.sessionId ? `session:${r.sessionId}` : r.id) : undefined; return h ? { ...r, repeats: h.repeats ?? 1, run: h.run, ...(h.snippet ? { snippet: h.snippet } : {}) } : r; }),
    hits: rest,
  };
}

/**
 * ticket 1327: a chat's title as wide as the row allows. A stored title is its first message cut short ("Write the sync conflict tests for two…");
 * when the first message is known and the title is its start, the row shows the message (first line, at most `max` characters) and the row cuts it
 * only where it runs out of room.
 */
export function fullTitle(label: string, first: string | undefined, max = 160): string {
  const l = core(label);
  const f = (first ?? '').split('\n')[0]!.trim();
  if (!f || !l || l === label.trim() || !f.toLowerCase().startsWith(l.toLowerCase()) || f.length <= l.length) return label;
  return f.length > max ? `${f.slice(0, max - 1).trimEnd()}\u2026` : f;
}

/**
 * ticket 935: the rows in the order they are drawn: each heading once, where its best row ranked, its rows in rank order. The list draws
 * rows under their headings, so without this the arrow keys followed the ranking and jumped between headings.
 */
export function inDrawnOrder<T extends Pick<PaletteItem, 'group' | 'heading'>>(rows: readonly T[]): T[] {
  const by = new Map<string, T[]>();
  for (const r of rows) {
    const h = headingOf(r);
    const list = by.get(h);
    if (list) list.push(r); else by.set(h, [r]);
  }
  return [...by.values()].flat();
}

/**
 * ticket 2043: a typed search shows chats found by name (`titles`, one line each) and found by what was said (`inMessages`, with that line).
 * A chat found by something else (its project, model, tags, a label) stays under "Chats", after both. The "Show N more" row of the chats stays last.
 */
export function byWhereMatched(rows: readonly PaletteItem[], query: string): PaletteItem[] {
  const { titles: byName, inMessages } = PALETTE_VIEW.copy;
  const chats = rows.map((r): PaletteItem => {
    if (r.group === 'Messages') return { ...r, heading: inMessages };
    if (r.group !== 'Chats' || r.heading || r.more) return r;
    if (r.snippet && !titleHas(query, r.label)) return { ...r, heading: inMessages };
    const { snippet: _said, ...rest } = r;
    return query.trim() && matchScore(query, r.label) !== null ? { ...rest, heading: byName } : rest;
  });
  const sections: string[] = [byName, inMessages, headingOf({ group: 'Chats' })];
  const found = sections.map((h) => chats.filter((r) => !r.more && headingOf(r) === h));
  found[1]!.sort((a, b) => b.recency - a.recency); // what was said reads newest first
  const last = sections.findLast((_, i) => found[i]!.length > 0);
  const headed = chats.map((r) => (r.group === 'Chats' && r.more && last ? { ...r, heading: last } : r));
  const first = headed.findIndex((r) => sections.includes(headingOf(r)));
  if (first < 0) return inDrawnOrder(headed);
  const others = (from: number, to?: number) => headed.slice(from, to).filter((r) => !sections.includes(headingOf(r)));
  return inDrawnOrder([...others(0, first), ...sections.flatMap((h, i) => [...found[i]!, ...headed.filter((r) => r.more && headingOf(r) === h)]), ...others(first)]);
}

/**
 * ticket 2043: among the Chats rows, names first (in rank order), then what was said, newest first, then the rest. Run before the caps, so the
 * newest hit is among the rows drawn.
 */
export function newestSaidFirst(rows: readonly PaletteItem[], query: string): PaletteItem[] {
  const rank = (r: PaletteItem): number => (r.snippet && !titleHas(query, r.label) ? 1 : matchScore(query, r.label) !== null ? 0 : 2);
  const inPlace = rows.filter((r) => r.group === 'Chats' && !r.more).sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? b.recency - a.recency : 0));
  let next = 0;
  return rows.map((r) => (r.group === 'Chats' && !r.more ? inPlace[next++]! : r));
}

/** Which filter a row belongs to. Chats started elsewhere have their own filter only while that Labs switch is on; else they are chats. */
export function kindOf(i: Pick<PaletteItem, 'group' | 'id'>, elsewhereOn: boolean): Exclude<PaletteKind, 'all'> {
  switch (i.group) {
    case 'Projects': return 'projects';
    case 'Commands': case 'Settings': return 'commands';
    case 'From terminal': return elsewhereOn ? 'elsewhere' : 'chats';
    case 'Archive': return i.id.startsWith('archived:project:') ? 'projects' : 'chats';
    case 'Messages': return i.id.startsWith('outside:') && elsewhereOn ? 'elsewhere' : 'chats';
    default: return 'chats';
  }
}

/**
 * Each group (in drawn order) keeps its first `caps[group]` rows; the rest are folded into one "Show N more" row at the group's end, which
 * opens that group's filter. A group without a cap is drawn whole.
 */
export function capWithMore(rows: readonly PaletteItem[], caps: Partial<Record<PaletteItem['group'], number>>, elsewhereOn: boolean): PaletteItem[] {
  const by = new Map<string, PaletteItem[]>();
  for (const r of rows) { const h = headingOf(r); const l = by.get(h); if (l) l.push(r); else by.set(h, [r]); }
  const out: PaletteItem[] = [];
  for (const [h, list] of by) {
    const first = list[0]!;
    const cap = caps[first.group];
    if (cap === undefined || list.length <= cap) { out.push(...list); continue; }
    out.push(...list.slice(0, cap));
    const n = list.length - cap;
    out.push({ id: `more:${h}`, group: first.group, ...(first.heading ? { heading: first.heading } : {}), label: PALETTE_VIEW.copy.more(n), more: kindOf(first, elsewhereOn), recency: 0, running: false, run: () => {} });
  }
  return out;
}

/** The footer count: how many rows of each kind are listed ("Show N more" rows are not results). */
export function paletteCounts(rows: readonly PaletteItem[], elsewhereOn: boolean): Partial<Record<'chats' | 'messages' | 'projects' | 'commands' | 'settings' | 'elsewhere', number>> {
  const c: Partial<Record<'chats' | 'messages' | 'projects' | 'commands' | 'settings' | 'elsewhere', number>> = {};
  for (const r of rows) {
    // "Show N more" and the All chats door are not results.
    if (r.more || (r.group === 'Chats' && r.id === 'cmd:chats.go')) continue;
    const k = r.group === 'Settings' ? 'settings' : r.group === 'Messages' && !r.sessionId && kindOf(r, elsewhereOn) === 'chats' ? 'messages' : kindOf(r, elsewhereOn);
    c[k] = (c[k] ?? 0) + 1;
  }
  return c;
}
