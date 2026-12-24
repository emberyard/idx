import { CHAT_SYNC, GEMINI_CLI, TRANSCRIPT_REPAIR } from './config.js';
import type { Message, Part } from './schemas/entities.js';

/**
 * A chat view of a transcript that a CLI replay corrupted, without touching what is stored (live Gemini chat, 4 Nov 2026).
 * Two faults wrote the same turns again: a `session/load` replay that ran on into new turns (old replies, old tool steps under
 * new ids, and the CLI's `[Thought: true]` / `[Function Call: …]` markers as text), and the app's own turns read back from the CLI's
 * session file as "Updated from terminal". This shows each row once:
 * - a read-back prompt that repeats one the app sent goes (each sent prompt absorbs one read-back copy);
 * - in a reply that shows a replay (a tool step whose id was already shown, a part marker, a read-back row, or nothing but repeats),
 *   repeated tool steps, marker text and replies or thoughts repeated word for word go; a reply left empty goes;
 * - a "Worked" summary with no work left in its turn goes, and an "Updated from terminal" divider whose rows all went goes.
 * A chat with none of these signs is returned as the same array (the per-turn memo stays valid). Copies are cached per message.
 */
export interface RepairedTranscript {
  messages: readonly Message[];
  /** Rows the chat view leaves out (prompts, replies, dividers, summaries). */
  hidden: number;
  /** The first row left out (where the "repeated rows hidden" divider goes), or null. */
  firstHiddenId: string | null;
}

const GEMINI_PLACEHOLDER = CHAT_SYNC.gemini.omittedPlaceholder;
const MARKERS = new RegExp(`(?:${GEMINI_CLI.partMarkerPattern})+`, 'g');
const HAS_MARKER = new RegExp(GEMINI_CLI.partMarkerPattern);
const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();
const isReadBack = (m: Message): boolean => TRANSCRIPT_REPAIR.readBackPrefixes.some((p) => m.id.startsWith(p));
const textOf = (m: Message): string => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
const promptText = (m: Message): string => norm(textOf(m));
const isPrompt = (m: Message): boolean => m.role === 'user' && !m.queued && !m.parts.some((p) => p.type === 'tool_result');
/** IDX-1825: a read-back user row that holds only the CLI's "binary content omitted" stand-in for an old picture (rows stored before read-back stripped it). */
const isPlaceholderPrompt = (m: Message): boolean => isPrompt(m) && isReadBack(m) && !m.parts.some((p) => p.type === 'image') && textOf(m).includes(GEMINI_PLACEHOLDER) && textOf(m).split(GEMINI_PLACEHOLDER).join('').trim() === '';
const isSynced = (m: Message): boolean => m.role === 'system' && m.parts.some((p) => p.type === 'synced');
/** A turn summary that only says how long the turn worked (the replay's own tiny "turns" left these behind). */
const onlyWorked = (m: Message): boolean => m.role === 'system' && m.parts.length > 0 && m.parts.every((p) => p.type === 'worked');
const prose = (p: Part): p is Extract<Part, { type: 'text' | 'thinking' }> => p.type === 'text' || p.type === 'thinking';
const isWork = (p: Part): boolean => p.type === 'tool_use' || (prose(p) && p.text.trim() !== '');

/** Cheap check first: no sign of a replay = nothing to repair (a terminal turn read back that repeats nothing is not one). */
function showsReplay(raw: readonly Message[]): boolean {
  const tools = new Set<string>();
  const sent = new Set<string>();
  const readBack: string[] = [];
  for (const m of raw) {
    if (m.parentToolUseId) continue;
    if (isPlaceholderPrompt(m)) return true;
    if (isPrompt(m)) { const t = textOf(m).trim(); if (isReadBack(m)) readBack.push(t); else sent.add(t); continue; }
    if (m.role !== 'assistant') continue;
    for (const p of m.parts) {
      if (p.type === 'tool_use') { if (tools.has(p.id)) return true; tools.add(p.id); }
      else if (p.type === 'text' && p.text.includes('[') && HAS_MARKER.test(p.text)) return true;
    }
  }
  return readBack.some((t) => sent.has(t));
}

const copies = new WeakMap<Message, Message>();
const samePart = (a: Part, b: Part): boolean => a === b || (prose(a) && prose(b) && a.type === b.type && a.text === b.text);
function withParts(m: Message, parts: Part[]): Message {
  const hit = copies.get(m);
  if (hit && hit.parts.length === parts.length && hit.parts.every((p, i) => samePart(p, parts[i]!))) return hit;
  const copy = { ...m, parts };
  copies.set(m, copy);
  return copy;
}

const repaired = new WeakMap<readonly Message[], RepairedTranscript>();

/** A clean chat (no replay) remembered by its first message, so a streamed token checks the new tail instead of every row. */
interface Clean {
  msgs: readonly Message[];
  /** Tool ids in every message except the last. The last is replaced on each token. */
  tools: Set<string>;
  sent: Set<string>;
}
const cleanByHead = new WeakMap<Message, Clean>();

function toolIds(m: Message): string[] {
  const ids: string[] = [];
  if (m.role !== 'assistant') return ids;
  for (const p of m.parts) if (p.type === 'tool_use') ids.push(p.id);
  return ids;
}

function tailBreaks(m: Message, tools: Set<string>, sent: Set<string>): boolean {
  if (m.parentToolUseId) return false;
  if (isPlaceholderPrompt(m)) return true;
  if (isPrompt(m) && isReadBack(m)) return sent.has(promptText(m));
  if (m.role !== 'assistant') return false;
  for (const p of m.parts) {
    if (p.type === 'tool_use' && tools.has(p.id)) return true;
    if (p.type === 'text' && p.text.includes('[') && HAS_MARKER.test(p.text)) return true;
  }
  return false;
}

function samePrefix(prev: readonly Message[], next: readonly Message[], keep: number): boolean {
  if (keep < 0 || next.length < keep) return false;
  for (let i = 0; i < keep; i++) if (prev[i] !== next[i]) return false;
  return true;
}

function stampClean(raw: readonly Message[]): void {
  const head = raw[0];
  if (!head || raw.length === 0) return;
  const tools = new Set<string>();
  const sent = new Set<string>();
  const last = raw.length - 1;
  for (let i = 0; i < last; i++) {
    const m = raw[i]!;
    if (m.parentToolUseId) continue;
    if (isPrompt(m) && !isReadBack(m)) sent.add(promptText(m));
    for (const id of toolIds(m)) tools.add(id);
  }
  cleanByHead.set(head, { msgs: raw, tools, sent });
}

export function repairReplays(raw: readonly Message[]): RepairedTranscript {
  const hit = repaired.get(raw);
  if (hit) return hit;
  const head = raw[0];
  const stamp = head ? cleanByHead.get(head) : undefined;
  if (stamp && raw.length > 0) {
    const prev = stamp.msgs;
    const last = raw[raw.length - 1]!;
    const replaced = raw.length === prev.length && last !== prev[prev.length - 1] && samePrefix(prev, raw, raw.length - 1);
    const appended = raw.length === prev.length + 1 && samePrefix(prev, raw, prev.length);
    if (replaced || appended) {
      // Only an added row brings new tool ids; replaced words keep the same set (copying it on every streamed token walked the chat's steps).
      const tools = appended ? new Set(stamp.tools) : stamp.tools;
      let sent = stamp.sent;
      if (appended) {
        const settled = prev[prev.length - 1]!;
        for (const id of toolIds(settled)) tools.add(id);
        // A prompt that is no longer the last row counts as sent too, else its read-back copy stayed on screen until a reload.
        if (!settled.parentToolUseId && isPrompt(settled) && !isReadBack(settled)) sent = new Set(sent).add(promptText(settled));
      }
      if (!tailBreaks(last, tools, sent)) {
        const out: RepairedTranscript = { messages: raw, hidden: 0, firstHiddenId: null };
        repaired.set(raw, out);
        cleanByHead.set(head!, { msgs: raw, tools, sent });
        return out;
      }
    }
  }
  const out = repairOnce(raw);
  repaired.set(raw, out);
  if (out.hidden === 0 && out.messages === raw) stampClean(raw);
  return out;
}

/**
 * ticket 1901: `raw` is `before` with the words of the assistant row `at` longer and nothing else changed. A clean chat stays clean unless
 * those words now hold a part marker (tool ids and prompts are the same). Records that and returns true; false = run `repairReplays`.
 */
export function repairAfterWords(before: readonly Message[], raw: readonly Message[], at: number): boolean {
  const was = repaired.get(before);
  if (!was || was.messages !== before || was.hidden !== 0) return false;
  if (raw[at]!.parts.some((p) => p.type === 'text' && p.text.includes('[') && HAS_MARKER.test(p.text))) return false;
  repaired.set(raw, { messages: raw, hidden: 0, firstHiddenId: null });
  const stamp = cleanByHead.get(before[0]!);
  if (stamp?.msgs === before) cleanByHead.set(raw[0]!, { ...stamp, msgs: raw });
  return true;
}

function repairOnce(raw: readonly Message[]): RepairedTranscript {
  if (!showsReplay(raw)) return { messages: raw, hidden: 0, firstHiddenId: null };
  const min = TRANSCRIPT_REPAIR.minRepeatChars;
  // Prompts the app itself sent (by text): each absorbs one read-back copy of itself.
  const sent = new Map<string, number>();
  for (const m of raw) if (isPrompt(m) && !isReadBack(m)) { const t = promptText(m); sent.set(t, (sent.get(t) ?? 0) + 1); }
  const tools = new Set<string>();
  const said = { text: new Set<string>(), thinking: new Set<string>() };
  const hide = new Set<string>();
  const out = new Map<string, Message>();
  for (const m of raw) {
    if (m.parentToolUseId) continue;
    if (isPlaceholderPrompt(m)) { hide.add(m.id); continue; }
    if (isPrompt(m) && isReadBack(m)) {
      const t = promptText(m);
      const n = sent.get(t) ?? 0;
      if (n > 0) { sent.set(t, n - 1); hide.add(m.id); }
      continue;
    }
    if (m.role !== 'assistant') continue;
    const repeatsTool = m.parts.some((p) => p.type === 'tool_use' && tools.has(p.id));
    const marked = m.parts.some((p) => p.type === 'text' && HAS_MARKER.test(p.text));
    const long = m.parts.filter((p): p is Extract<Part, { type: 'text' | 'thinking' }> => prose(p) && norm(p.text).length >= min);
    const allRepeat = long.length > 0 && long.every((p) => said[p.type].has(norm(p.text)));
    const replayed = repeatsTool || marked || allRepeat || isReadBack(m);
    const kept: Part[] = [];
    for (const p of m.parts) {
      if (p.type === 'tool_use') {
        const seen = tools.has(p.id);
        tools.add(p.id);
        if (seen && replayed) continue;
      } else if (prose(p)) {
        const text = p.type === 'text' && replayed ? p.text.replace(MARKERS, '') : p.text;
        const n = norm(text);
        const repeat = n.length >= min && said[p.type].has(n);
        if (n.length >= min) said[p.type].add(n);
        if (replayed && (n === '' || repeat)) continue;
        if (text !== p.text) { kept.push({ ...p, text }); continue; }
      }
      kept.push(p);
    }
    if (kept.length === m.parts.length && kept.every((p, i) => p === m.parts[i])) continue;
    if (!kept.some((p) => isWork(p) || p.type === 'image')) hide.add(m.id);
    else out.set(m.id, withParts(m, kept));
  }
  // Summaries with no work left in their turn, then dividers whose rows all went (rows read back share the divider's time).
  let work = false;
  for (const m of raw) {
    if (m.parentToolUseId) continue;
    if (isPrompt(m) || isSynced(m)) { work = false; continue; }
    if (m.role === 'assistant' && !hide.has(m.id) && (out.get(m.id) ?? m).parts.some(isWork)) work = true;
    if (onlyWorked(m) && !work) hide.add(m.id);
  }
  // A divider and the rows it read back share one time (showSynced); order among equal times is not relied on.
  const readBackAt = new Map<number, { rows: number; gone: number }>();
  for (const m of raw) {
    if (!isReadBack(m) || m.role === 'tool') continue;
    const c = readBackAt.get(m.ts) ?? { rows: 0, gone: 0 };
    c.rows += 1;
    if (hide.has(m.id)) c.gone += 1;
    readBackAt.set(m.ts, c);
  }
  for (const m of raw) {
    const c = isSynced(m) ? readBackAt.get(m.ts) : undefined;
    if (c && c.rows > 0 && c.gone === c.rows) hide.add(m.id);
  }
  if (hide.size === 0 && out.size === 0) return { messages: raw, hidden: 0, firstHiddenId: null };
  const messages: Message[] = [];
  let firstHiddenId: string | null = null;
  for (const m of raw) {
    if (hide.has(m.id)) { firstHiddenId ??= m.id; continue; }
    messages.push(out.get(m.id) ?? m);
  }
  return { messages, hidden: hide.size, firstHiddenId };
}
