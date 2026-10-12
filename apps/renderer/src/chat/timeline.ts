import type { Usage } from './usage';
import type { Message, Part } from '../host/rpc';

export interface ChangedFile { path: string; add: number; del: number }
export interface ToolCall { id: string; name: string; input: unknown; output: string | null; isError: boolean }
export type WorkEntry = { kind: 'tool'; call: ToolCall } | { kind: 'thinking'; text: string } | { kind: 'note'; text: string };
export type TimelineItem =
  /** `queued` (ticket 63): sent mid-turn, not yet delivered to Claude; always shown last, editable / cancellable. */
  | { kind: 'user'; id: string; text: string; images: string[]; queued?: true }
  /** ticket 63: "Updated from terminal": the turns after it were read back from a terminal session. */
  | { kind: 'synced'; id: string; count: number }
  | { kind: 'work'; id: string; durationMs: number | null; startedAt: number; entries: WorkEntry[]; live: boolean; usage?: Usage }
  | { kind: 'text'; id: string; text: string; streaming: boolean; answer?: Answer }
  | { kind: 'files'; id: string; messageId: string; files: ChangedFile[]; diff: boolean };

/** Set on the last prose of a finished turn: the whole answer as markdown and the prompt it answers. */
/** `usage` only on turns with no work row (text-only), where "Worked for…" cannot carry it. */
export interface Answer { markdown: string; promptId: string | null; usage?: Usage }
interface Turn { startedAt: number; promptId: string | null; parts: { part: Part; messageId: string }[] }
/** An empty thinking block (the API omitted its summary) is no work at all: it shows nothing (ticket 63). */
const isWork = (p: Part) => p.type === 'tool_use' || p.type === 'tool_result' || (p.type === 'thinking' && p.text.trim() !== '');
const stringify = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));
const isPrompt = (m: Message) => m.role === 'user' && !m.parts.some((p) => p.type === 'tool_result');

function foldTurn(turn: Turn, live: boolean): TimelineItem[] {
  const { parts } = turn;
  let lastWork = -1;
  parts.forEach((p, i) => { if (isWork(p.part)) lastWork = i; });
  const items: TimelineItem[] = [];
  if (lastWork >= 0 || live) {
    const entries: WorkEntry[] = [];
    const calls = new Map<string, ToolCall>();
    for (const { part } of parts.slice(0, lastWork + 1)) {
      if (part.type === 'tool_use') {
        const call: ToolCall = { id: part.id, name: part.name, input: part.input, output: null, isError: false };
        calls.set(part.id, call);
        entries.push({ kind: 'tool', call });
      } else if (part.type === 'tool_result') {
        const c = calls.get(part.id);
        if (c) { c.output = stringify(part.output); c.isError = part.isError; }
      } else if (part.type === 'thinking') { if (part.text.trim()) entries.push({ kind: 'thinking', text: part.text }); }
      else if (part.type === 'text' && part.text.trim()) entries.push({ kind: 'note', text: part.text });
    }
    const worked = parts.find((p) => p.part.type === 'worked')?.part;
    const usage = parts.find((p) => p.part.type === 'usage')?.part;
    items.push({
      kind: 'work',
      id: `work-${parts[0]?.messageId ?? turn.startedAt}`,
      durationMs: worked?.type === 'worked' ? worked.durationMs : null,
      startedAt: turn.startedAt,
      entries,
      live,
      ...(usage?.type === 'usage' ? { usage } : {}),
    });
  }
  parts.slice(lastWork + 1).forEach(({ part, messageId }, i) => {
    if (part.type === 'text' && part.text.trim()) items.push({ kind: 'text', id: `${messageId}-${i}`, text: part.text, streaming: false });
    if (part.type === 'files_changed') items.push({ kind: 'files', id: `${messageId}-files`, messageId, files: part.files, diff: part.diff === true });
  });
  const last = items.at(-1);
  if (live && last?.kind === 'text') last.streaming = true;
  const prose = items.filter((i): i is Extract<TimelineItem, { kind: 'text' }> => i.kind === 'text');
  const final = prose.at(-1);
  const usage = lastWork < 0 ? parts.find((p) => p.part.type === 'usage')?.part : undefined;
  if (!live && final) {
    final.answer = { markdown: prose.map((p) => p.text.trim()).join('\n\n'), promptId: turn.promptId, ...(usage?.type === 'usage' ? { usage } : {}) };
  }
  return items;
}

interface Group { prompt: Message | null; startedAt: number; msgs: Message[] }
interface Cached { startedAt: number; msgs: readonly Message[]; live: boolean; items: TimelineItem[] }

/**
 * Per-turn memo keyed by the turn's first message object. Messages are immutable in the store (an update
 * replaces the object), so a turn whose message objects are all the same yields the same item objects, and
 * memoised rows skip re-rendering. While a reply streams only the last turn is rebuilt.
 */
const turnCache = new WeakMap<Message, Cached>();

function sameRefs(a: readonly Message[], b: readonly Message[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function userItem(m: Message): TimelineItem {
  return {
    kind: 'user',
    id: m.id,
    text: m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n'),
    images: m.parts.flatMap((p) => (p.type === 'image' ? [p.path] : [])),
    ...(m.queued ? { queued: true as const } : {}),
  };
}

const syncedPart = (m: Message) => (m.role === 'system' ? m.parts.find((p) => p.type === 'synced') : undefined);
/** Queued items are rebuilt only when their message object changes. */
const queuedCache = new WeakMap<Message, TimelineItem>();

function groupItems(g: Group, live: boolean): TimelineItem[] {
  const key = g.prompt ?? g.msgs[0];
  if (!key) return [];
  const hit = turnCache.get(key);
  if (hit && hit.live === live && hit.startedAt === g.startedAt && sameRefs(hit.msgs, g.msgs)) return hit.items;
  const turn: Turn = { startedAt: g.startedAt, promptId: g.prompt?.id ?? null, parts: [] };
  for (const m of g.msgs) for (const part of m.parts) turn.parts.push({ part, messageId: m.id });
  // The key is the prompt object itself, so a cached prompt item is still current when only the reply changed.
  const prompt = g.prompt ? (hit?.items[0]?.kind === 'user' ? hit.items[0] : userItem(g.prompt)) : null;
  const items = [...(prompt ? [prompt] : []), ...foldTurn(turn, live)];
  turnCache.set(key, { startedAt: g.startedAt, msgs: g.msgs, live, items });
  return items;
}

export function buildTimeline(messages: readonly Message[], working: boolean): TimelineItem[] {
  const groups: (Group | { synced: TimelineItem })[] = [];
  const queued: Message[] = [];
  let g: Group | null = null;
  for (const m of messages) {
    // ticket 63: a queued message is not part of any turn yet (Claude has not seen it): it waits at the bottom.
    if (m.queued) { queued.push(m); continue; }
    const synced = syncedPart(m);
    if (synced?.type === 'synced') {
      groups.push({ synced: { kind: 'synced', id: m.id, count: synced.count } });
      g = null;
      continue;
    }
    if (isPrompt(m)) {
      g = { prompt: m, startedAt: m.ts, msgs: [] };
      groups.push(g);
    } else {
      if (!g) { g = { prompt: null, startedAt: m.ts, msgs: [] }; groups.push(g); }
      g.msgs.push(m);
    }
  }
  let lastTurn = -1;
  groups.forEach((grp, i) => { if (!('synced' in grp)) lastTurn = i; });
  const out: TimelineItem[] = [];
  groups.forEach((grp, i) => {
    if ('synced' in grp) out.push(grp.synced);
    else out.push(...groupItems(grp, i === lastTurn && working));
  });
  for (const m of queued) {
    let item = queuedCache.get(m);
    if (!item) { item = userItem(m); queuedCache.set(m, item); }
    out.push(item);
  }
  return out;
}
