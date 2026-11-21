/**
 * One memory for every agent. Pure: masking, the preface a chat is handed, and the end-of-chat suggestions.
 * No files and no clock. The host owns the store.
 */

import { APP_MEMORY, MEMORY_AGENTS, type MemoryAgent } from './config-memory.js';
import { maskSecret } from './secret-scan.js';

export type MemoryScope = 'you' | 'project';
export type MemoryKind = 'note' | 'decision';
export type MemoryOrigin = 'remember' | 'suggestion' | 'import' | 'manual';
export type MemoryChannel = 'system-prompt' | 'preface' | 'none';
export type InstructionHow = 'loaded-by-agent' | 'preface' | 'too-large' | 'unreadable';

export interface ComposeItem {
  id: string;
  scope: MemoryScope;
  text: string;
}

export interface ComposeFile {
  scope: MemoryScope;
  path: string;
  how: InstructionHow;
  body?: string;
}

export interface MemoryInstruction {
  scope: MemoryScope;
  path: string;
  how: InstructionHow;
  includedChars: number;
}

export interface MemoryDelivery {
  channel: MemoryChannel;
  text: string;
  itemIds: string[];
  instructions: MemoryInstruction[];
  agent: string;
}

export interface InstructionRead {
  scope: MemoryScope;
  rel: string;
  exists: boolean;
  tooLarge: boolean;
  unreadable: boolean;
  text: string;
}

export interface MemorySuggestion {
  text: string;
  kind: MemoryKind;
}

const secretRes = APP_MEMORY.secretPatterns.map((p) => new RegExp(p.re, 'g'));

/** Claude takes notes in the system prompt. The other agents take them once, ahead of the first message. A terminal takes none. */
export function channelForAgent(kind: string): MemoryChannel {
  if (kind === 'claude') return 'system-prompt';
  if ((MEMORY_AGENTS as readonly string[]).includes(kind)) return 'preface';
  return 'none';
}

export function isMemoryAgent(kind: string): kind is MemoryAgent {
  return (MEMORY_AGENTS as readonly string[]).includes(kind);
}

/** `all` reaches every agent. An empty list reaches none. */
export function agentReceives(agents: 'all' | readonly string[], agent: string): boolean {
  if (agents === 'all') return true;
  return agents.includes(agent);
}

export function normalizeMemory(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Replace obvious keys. A note that is only a key is refused and must not be stored. */
export function maskMemoryText(raw: string): { text: string; masked: number; refused: boolean } {
  let masked = 0;
  let text = raw;
  for (const rx of secretRes) {
    rx.lastIndex = 0;
    text = text.replace(rx, (hit) => {
      masked += 1;
      return maskSecret(hit);
    });
  }
  text = text.trim();
  const remainder = text.replace(/••••[A-Za-z0-9/+_.=-]{0,12}/g, '').replace(/••••/g, '').trim();
  const refused = masked > 0 && remainder.length < 8;
  return { text, masked, refused };
}

/** AGENTS.md is loaded by Claude only when the project has no CLAUDE.md. */
export function claudeProjectLoaded(existing: readonly string[]): string[] {
  const claude = existing.filter((p) => p === 'CLAUDE.md' || p === '.claude/CLAUDE.md');
  if (claude.length > 0) return claude;
  return existing.filter((p) => p === 'AGENTS.md');
}

/**
 * Which instruction files go into the preface, and which the agent already loads.
 * Claude and Grok are not handed a second copy of a file they load themselves.
 * Grok's own user-level file is unconfirmed, so the person's CLAUDE.md is copied in for Grok.
 * Nothing here writes a file.
 */
export function instructionPlan(agent: string, reads: readonly InstructionRead[]): ComposeFile[] {
  const out: ComposeFile[] = [];
  const present = reads.filter((r) => r.exists);
  const push = (r: InstructionRead, how: 'loaded-by-agent' | 'preface'): void => {
    if (r.unreadable) out.push({ scope: r.scope, path: r.rel, how: 'unreadable' });
    else if (r.tooLarge) out.push({ scope: r.scope, path: r.rel, how: 'too-large' });
    else if (how === 'loaded-by-agent') out.push({ scope: r.scope, path: r.rel, how });
    else out.push({ scope: r.scope, path: r.rel, how: 'preface', body: r.text.slice(0, APP_MEMORY.instructionChars) });
  };
  const you = present.filter((r) => r.scope === 'you');
  const project = present.filter((r) => r.scope === 'project');
  if (agent === 'claude') {
    for (const r of you) push(r, 'loaded-by-agent');
    const loaded = new Set(claudeProjectLoaded(project.map((r) => r.rel)));
    for (const r of project) if (loaded.has(r.rel)) push(r, 'loaded-by-agent');
    return out;
  }
  if (agent === 'grok') {
    const projectFiles: readonly string[] = APP_MEMORY.files.project;
    for (const r of you) push(r, 'preface');
    for (const r of project) if (projectFiles.includes(r.rel)) push(r, 'loaded-by-agent');
    return out;
  }
  if (channelForAgent(agent) === 'none') return out;
  for (const r of you) push(r, 'preface');
  for (const r of project) push(r, 'preface');
  return out;
}

/** The exact text a chat is handed. Newest notes first, you then this project. Capped. */
export function composePreface(items: readonly ComposeItem[], files: readonly ComposeFile[]): { text: string; itemIds: string[]; instructions: MemoryInstruction[] } {
  const shown = items.slice(0, APP_MEMORY.prefaceItemMax);
  const lines: string[] = [];
  if (shown.length > 0) {
    lines.push(APP_MEMORY.preface.notesHeader);
    for (const scope of ['you', 'project'] as const) {
      const group = shown.filter((i) => i.scope === scope);
      if (group.length === 0) continue;
      lines.push(APP_MEMORY.scope[scope]);
      for (const i of group) lines.push(`- ${i.text}`);
    }
    const more = items.length - shown.length;
    if (more > 0) lines.push(APP_MEMORY.preface.more(more));
  }
  const loaded = files.filter((f) => f.how === 'loaded-by-agent');
  const copied = files.filter((f) => f.how === 'preface');
  const problems = files.filter((f) => f.how === 'too-large' || f.how === 'unreadable');
  const block = (header: string, rows: string[]): void => {
    if (rows.length === 0) return;
    if (lines.length > 0) lines.push('');
    lines.push(header);
    lines.push(...rows);
  };
  block(APP_MEMORY.preface.loadedHeader, loaded.map((f) => `- ${f.path}`));
  block(APP_MEMORY.preface.copiedHeader, copied.flatMap((f) => [`${APP_MEMORY.scope[f.scope]} — ${f.path}`, f.body ?? '']));
  block(APP_MEMORY.preface.problemHeader, problems.map((f) => `- ${f.path}: ${f.how === 'too-large' ? APP_MEMORY.preface.tooLarge : APP_MEMORY.preface.unreadable}`));
  return {
    text: lines.join('\n'),
    itemIds: shown.map((i) => i.id),
    instructions: files.map((f) => ({ scope: f.scope, path: f.path, how: f.how, includedChars: f.how === 'preface' ? (f.body ?? '').length : 0 })),
  };
}

export function searchMemory<T extends { text: string; sourceTitle?: string | null }>(items: readonly T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0) return [...items];
  return items.filter((item) => {
    const hay = `${item.text} ${item.sourceTitle ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

const FENCE = /```[\s\S]*?```/g;

function outsideFences(text: string): string {
  return text.replace(FENCE, '\n');
}

/** Lines a person can choose to keep. Nothing is saved here. Secrets, code fences and repeats are dropped. */
export function suggestLines(userText: string, assistantText: string, taken: ReadonlySet<string>): MemorySuggestion[] {
  const out: MemorySuggestion[] = [];
  const seen = new Set(taken);
  const push = (raw: string, kind: MemoryKind): void => {
    if (out.length >= APP_MEMORY.suggestMax) return;
    const text = raw.replace(/\s+/g, ' ').trim();
    if (text.length < APP_MEMORY.suggestMin || text.length > 400) return;
    const masked = maskMemoryText(text);
    if (masked.refused || masked.text.length < APP_MEMORY.suggestMin) return;
    const key = normalizeMemory(masked.text);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ text: masked.text, kind });
  };
  const take = (line: string): void => {
    const t = line.replace(/^[-*]\s+/, '').trim();
    if (t === '') return;
    let m = /^(?:please\s+)?remember(?:\s+that)?\s+(.+)$/i.exec(t);
    if (m?.[1]) { push(m[1], 'note'); return; }
    m = /^(?:please\s+)?note(?:\s+that)?\s+(.+)$/i.exec(t);
    if (m?.[1]) { push(m[1], 'note'); return; }
    m = /^from now on[,:]?\s+(.+)$/i.exec(t);
    if (m?.[1]) { push(m[1], 'note'); return; }
    m = /^(?:we decided(?:\s+that)?|decided that)\s+(.+)$/i.exec(t);
    if (m?.[1]) { push(m[1], 'decision'); return; }
    m = /^decision:\s*(.+)$/i.exec(t);
    if (m?.[1]) { push(m[1], 'decision'); return; }
    if (/^(?:always|never)\b/i.test(t)) push(t, 'note');
  };
  for (const blob of [userText, assistantText]) {
    for (const line of outsideFences(blob).split('\n')) take(line);
  }
  return out;
}
