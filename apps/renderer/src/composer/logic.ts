import type { Message } from '../host/rpc';

export type KeyIntent = 'send' | 'queue' | 'now' | 'redirect' | 'history-prev' | 'history-next' | 'none';
export interface KeyCtx {
  working: boolean; menuOpen: boolean; caretAtStart: boolean; caretAtEnd: boolean; empty: boolean; browsingHistory: boolean;
  /** Ticket 350: the caret is on the first / last visual row (a wrapped line counts); history steps from there, like the CLI. Default: the very start / end. */
  firstRow?: boolean; lastRow?: boolean;
}

export function keyIntent(e: { key: string; shiftKey: boolean; metaKey: boolean; isComposing: boolean; ctrlKey?: boolean }, c: KeyCtx): KeyIntent {
  if (e.isComposing || c.menuOpen) return 'none';
  if (e.key === 'Enter' && !e.shiftKey) {
    if (e.metaKey) return c.working ? 'redirect' : 'send';
    // ticket 199: ⌃↵ is the claude CLI's own "send now" key; on an idle chat it is just Send.
    if (e.ctrlKey) return c.working ? 'now' : 'send';
    return c.working ? 'queue' : 'send';
  }
  if (e.key === 'ArrowUp' && (c.firstRow ?? c.caretAtStart) && (c.empty || c.browsingHistory)) return 'history-prev';
  if (e.key === 'ArrowDown' && c.browsingHistory && (c.lastRow ?? c.caretAtEnd)) return 'history-next';
  return 'none';
}

export interface HistoryState { index: number | null; draft: string }
export const HISTORY_IDLE: HistoryState = { index: null, draft: '' };

export function historyStep(s: HistoryState, dir: 'prev' | 'next', prompts: readonly string[], current: string): { state: HistoryState; text: string } {
  if (dir === 'prev') {
    if (prompts.length === 0) return { state: s, text: current };
    const index = s.index === null ? prompts.length - 1 : Math.max(0, s.index - 1);
    return { state: { index, draft: s.index === null ? current : s.draft }, text: prompts[index] ?? current };
  }
  if (s.index === null) return { state: s, text: current };
  const index = s.index + 1;
  if (index >= prompts.length) return { state: HISTORY_IDLE, text: s.draft };
  return { state: { ...s, index }, text: prompts[index] ?? current };
}

export function promptHistory(messages: readonly Message[], limit: number): string[] {
  return messages
    .flatMap((m) => {
      if (m.role === 'user') return [m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n')];
      // ticket 357: a command run with `!` is in the history as `!command` (it comes back in shell mode).
      const ran = m.role === 'system' ? m.parts.find((p) => p.type === 'shell') : undefined;
      return ran?.type === 'shell' ? [`!${ran.command.trim()}`] : [];
    })
    .filter((t) => t.trim().length > 0)
    .slice(-limit);
}

/**
 * Ticket 350: the list Up walks, oldest to newest: the project's earlier prompts (the host sends them newest first, across
 * every chat) with this chat's own prompts last, so the nearest Up is always the last thing said here. A prompt that
 * appears twice keeps only its latest place, as in the CLI's history.
 */
export function mergeHistory(project: readonly string[], chat: readonly string[], limit: number): string[] {
  const all = [...[...project].reverse(), ...chat];
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = all.length - 1; i >= 0; i--) {
    const t = all[i]!;
    if (seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out.reverse().slice(-limit);
}
