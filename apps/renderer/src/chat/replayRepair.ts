import { create } from 'zustand';
import { GEMINI_CLI, TRANSCRIPT_REPAIR } from '#config';
import type { Message, Part } from '../host/rpc';

/**
 * A chat view of a transcript that a CLI replay corrupted, without touching what is stored (live Gemini chat, 4 Nov 2026).
 * Two faults wrote the same turns again: a `session/load` replay that ran on into new turns (old replies, old tool steps under
 * new ids, and the CLI's `[Thought: true]` / `[Function Call: …]` markers as text), and IDX's own turns read back from the CLI's
 * session file as "Updated from terminal". This shows each row once:
 * - a read-back prompt that repeats one IDX sent goes (each sent prompt absorbs one read-back copy);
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

const MARKERS = new RegExp(`(?:${GEMINI_CLI.partMarkerPattern})+`, 'g');
const HAS_MARKER = new RegExp(GEMINI_CLI.partMarkerPattern);
const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();
const isReadBack = (m: Message): boolean => TRANSCRIPT_REPAIR.readBackPrefixes.some((p) => m.id.startsWith(p));
const promptText = (m: Message): string => norm(m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n'));
const isPrompt = (m: Message): boolean => m.role === 'user' && !m.queued && !m.parts.some((p) => p.type === 'tool_result');
const isSynced = (m: Message): boolean => m.role === 'system' && m.parts.some((p) => p.type === 'synced');
/** A turn summary that only says how long the turn worked (the replay's own tiny "turns" left these behind). */
const onlyWorked = (m: Message): boolean => m.role === 'system' && m.parts.length > 0 && m.parts.every((p) => p.type === 'worked');
const prose = (p: Part): p is Extract<Part, { type: 'text' | 'thinking' }> => p.type === 'text' || p.type === 'thinking';
const isWork = (p: Part): boolean => p.type === 'tool_use' || (prose(p) && p.text.trim() !== '');

/** Cheap check first: no sign of a replay = nothing to repair. */
function showsReplay(raw: readonly Message[]): boolean {
  const tools = new Set<string>();
  let readBack = false;
  for (const m of raw) {
    if (m.parentToolUseId) continue;
    if (isReadBack(m)) readBack = true;
    if (m.role !== 'assistant') continue;
    for (const p of m.parts) {
      if (p.type === 'tool_use') { if (tools.has(p.id)) return true; tools.add(p.id); }
      else if (p.type === 'text' && p.text.includes('[') && HAS_MARKER.test(p.text)) return true;
    }
  }
  return readBack;
}

const copies = new WeakMap<Message, { key: string; copy: Message }>();
function withParts(m: Message, parts: Part[]): Message {
  const key = parts.map((p) => (prose(p) ? `${p.type}:${p.text.length}:${p.text.slice(0, 16)}` : p.type === 'tool_use' ? p.id : p.type)).join('|');
  const hit = copies.get(m);
  if (hit && hit.key === key) return hit.copy;
  const copy = { ...m, parts };
  copies.set(m, { key, copy });
  return copy;
}

export function repairReplays(raw: readonly Message[]): RepairedTranscript {
  if (!showsReplay(raw)) return { messages: raw, hidden: 0, firstHiddenId: null };
  const min = TRANSCRIPT_REPAIR.minRepeatChars;
  // Prompts IDX itself sent (by text): each absorbs one read-back copy of itself.
  const sent = new Map<string, number>();
  for (const m of raw) if (isPrompt(m) && !isReadBack(m)) { const t = promptText(m); sent.set(t, (sent.get(t) ?? 0) + 1); }
  const tools = new Set<string>();
  const said = { text: new Set<string>(), thinking: new Set<string>() };
  const hide = new Set<string>();
  const out = new Map<string, Message>();
  for (const m of raw) {
    if (m.parentToolUseId) continue;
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
  raw.forEach((m, i) => {
    if (!isSynced(m)) return;
    let rows = 0; let gone = 0;
    for (let j = i + 1; j < raw.length; j++) {
      const r = raw[j]!;
      if (r.ts !== m.ts || isSynced(r)) break;
      if (r.role === 'tool') continue;
      rows += 1;
      if (hide.has(r.id)) gone += 1;
    }
    if (rows > 0 && gone === rows) hide.add(m.id);
  });
  if (hide.size === 0 && out.size === 0) return { messages: raw, hidden: 0, firstHiddenId: null };
  const messages: Message[] = [];
  let firstHiddenId: string | null = null;
  for (const m of raw) {
    if (hide.has(m.id)) { firstHiddenId ??= m.id; continue; }
    messages.push(out.get(m.id) ?? m);
  }
  return { messages, hidden: hide.size, firstHiddenId };
}

/** Chats shown as stored ("Show raw transcript"), for this window's life. Per chat; the repaired view is the default. */
export const useRawTranscript = create<{ raw: Readonly<Record<string, true>>; toggle(sessionId: string): void }>((set) => ({
  raw: {},
  toggle: (sessionId) => set((s) => {
    const raw = { ...s.raw };
    if (raw[sessionId]) delete raw[sessionId]; else raw[sessionId] = true;
    return { raw };
  }),
}));
