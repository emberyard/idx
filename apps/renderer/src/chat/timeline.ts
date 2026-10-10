import type { Message, Part } from '../host/rpc';

export interface ChangedFile { path: string; add: number; del: number }
export interface ToolCall { id: string; name: string; input: unknown; output: string | null; isError: boolean }
export type WorkEntry = { kind: 'tool'; call: ToolCall } | { kind: 'thinking'; text: string } | { kind: 'note'; text: string };
export type TimelineItem =
  | { kind: 'user'; id: string; text: string; images: string[] }
  | { kind: 'work'; id: string; durationMs: number | null; startedAt: number; entries: WorkEntry[]; live: boolean }
  | { kind: 'text'; id: string; text: string; streaming: boolean; answer?: Answer }
  | { kind: 'files'; id: string; messageId: string; files: ChangedFile[]; diff: boolean };

/** Set on the last prose of a finished turn: the whole answer as markdown and the prompt it answers. */
export interface Answer { markdown: string; promptId: string | null }
interface Turn { startedAt: number; promptId: string | null; parts: { part: Part; messageId: string }[] }
const isWork = (p: Part) => p.type === 'tool_use' || p.type === 'tool_result' || p.type === 'thinking';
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
      } else if (part.type === 'thinking') entries.push({ kind: 'thinking', text: part.text });
      else if (part.type === 'text' && part.text.trim()) entries.push({ kind: 'note', text: part.text });
    }
    const worked = parts.find((p) => p.part.type === 'worked')?.part;
    items.push({
      kind: 'work',
      id: `work-${parts[0]?.messageId ?? turn.startedAt}`,
      durationMs: worked?.type === 'worked' ? worked.durationMs : null,
      startedAt: turn.startedAt,
      entries,
      live,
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
  if (!live && final) final.answer = { markdown: prose.map((p) => p.text.trim()).join('\n\n'), promptId: turn.promptId };
  return items;
}

export function buildTimeline(messages: readonly Message[], working: boolean): TimelineItem[] {
  const out: TimelineItem[] = [];
  let turn: Turn | null = null;
  for (const m of messages) {
    if (isPrompt(m)) {
      if (turn) out.push(...foldTurn(turn, false));
      out.push({
        kind: 'user',
        id: m.id,
        text: m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n'),
        images: m.parts.flatMap((p) => (p.type === 'image' ? [p.path] : [])),
      });
      turn = { startedAt: m.ts, promptId: m.id, parts: [] };
    } else {
      turn ??= { startedAt: m.ts, promptId: null, parts: [] };
      for (const part of m.parts) turn.parts.push({ part, messageId: m.id });
    }
  }
  if (turn) out.push(...foldTurn(turn, working));
  return out;
}
