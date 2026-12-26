import { LESSONS, plainChatText } from '#config';
import type { LessonEvidence, Message } from '../host/rpc';

/** ticket 522: what the evidence picker can attach from the chat in front: a message, a file a tool touched, a command and its output. */
export type EvidenceGroup = 'message' | 'file' | 'command';
export interface EvidenceOption {
  /** Stable for one source, so a source already attached shows as Attached. */
  key: string;
  group: EvidenceGroup;
  label: string;
  /** A short quote shown under the label. */
  detail: string;
  evidence: LessonEvidence;
}

const P = LESSONS.picker;
const one = (s: string): string => s.replace(/\s+/g, ' ').trim();
const clip = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);
const base = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
const inputOf = (input: unknown): Record<string, unknown> => (input && typeof input === 'object' ? (input as Record<string, unknown>) : {});

/** The key under which the same source is recognised (the same message, the same file in the same chat, the same command step). */
export const evidenceKey = (e: Pick<LessonEvidence, 'kind' | 'ref' | 'sessionId' | 'messageId'>): string => `${e.kind}|${e.sessionId ?? ''}|${e.kind === 'command' ? e.messageId ?? '' : ''}|${e.ref}`;

/** Newest first, at most `picker.maxOptions`. Reads only the messages the window already holds; nothing is sent anywhere. */
export function collectEvidence(messages: readonly Message[], sessionId: string): EvidenceOption[] {
  const out: EvidenceOption[] = [];
  const files = new Set<string>();
  for (const m of [...messages].reverse()) {
    if (m.queued) continue;
    const results = new Map<string, { isError: boolean; output: string }>();
    for (const p of m.parts) if (p.type === 'tool_result') results.set(p.id, { isError: p.isError, output: p.output });
    const text = one(plainChatText(m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join(' ')));
    if ((m.role === 'user' || m.role === 'assistant') && text) {
      const who = m.role === 'user' ? LESSONS.copy.evidence.you : LESSONS.copy.evidence.agent;
      out.push({ key: evidenceKey({ kind: 'message', ref: m.id, sessionId }), group: 'message', label: `${who}: ${clip(text, P.snippet)}`, detail: '', evidence: { kind: 'message', label: clip(`${who}: ${text}`, LESSONS.limits.evidenceLabel), ref: m.id, sessionId, messageId: m.id, at: m.ts } });
    }
    for (const p of m.parts) {
      if (p.type === 'tool_use') {
        const input = inputOf(p.input);
        const path = P.fileKeys.map((k) => input[k]).find((v): v is string => typeof v === 'string' && v !== '');
        if (path && !files.has(path)) {
          files.add(path);
          out.push({ key: evidenceKey({ kind: 'file', ref: path, sessionId }), group: 'file', label: base(path), detail: path, evidence: { kind: 'file', label: clip(base(path), LESSONS.limits.evidenceLabel), ref: path.slice(0, LESSONS.limits.evidenceRef), sessionId, messageId: m.id, at: m.ts } });
        }
        const cmd = typeof input.command === 'string' && P.commandTools.includes(p.name) ? input.command : '';
        if (cmd) {
          const r = results.get(p.id);
          const out1 = r ? one(r.output) : '';
          out.push({ key: evidenceKey({ kind: 'command', ref: cmd.slice(0, LESSONS.limits.evidenceRef), sessionId, messageId: m.id }), group: 'command', label: clip(one(cmd), P.snippet), detail: out1 ? clip(out1, P.snippet) : '', evidence: { kind: 'command', label: clip(`${r?.isError ? 'Failed: ' : ''}${one(cmd)}`, LESSONS.limits.evidenceLabel), ref: cmd.slice(0, LESSONS.limits.evidenceRef), sessionId, messageId: m.id, at: m.ts } });
        }
      } else if (p.type === 'shell' && p.command) {
        out.push({ key: evidenceKey({ kind: 'command', ref: p.command.slice(0, LESSONS.limits.evidenceRef), sessionId, messageId: m.id }), group: 'command', label: clip(one(p.command), P.snippet), detail: clip(one(p.output), P.snippet), evidence: { kind: 'command', label: clip(`${p.exitCode ? 'Failed: ' : ''}${one(p.command)}`, LESSONS.limits.evidenceLabel), ref: p.command.slice(0, LESSONS.limits.evidenceRef), sessionId, messageId: m.id, at: m.ts } });
      }
    }
    if (out.length >= P.maxOptions) break;
  }
  return out.slice(0, P.maxOptions);
}
