import type { Message } from '../host/rpc';

export type KeyIntent = 'send' | 'queue' | 'now' | 'redirect' | 'history-prev' | 'history-next' | 'none';
export interface KeyCtx { working: boolean; menuOpen: boolean; caretAtStart: boolean; caretAtEnd: boolean; empty: boolean; browsingHistory: boolean }

export function keyIntent(e: { key: string; shiftKey: boolean; metaKey: boolean; isComposing: boolean; ctrlKey?: boolean }, c: KeyCtx): KeyIntent {
  if (e.isComposing || c.menuOpen) return 'none';
  if (e.key === 'Enter' && !e.shiftKey) {
    if (e.metaKey) return c.working ? 'redirect' : 'send';
    // ticket 199: ⌃↵ is the claude CLI's own "send now" key; on an idle chat it is just Send.
    if (e.ctrlKey) return c.working ? 'now' : 'send';
    return c.working ? 'queue' : 'send';
  }
  if (e.key === 'ArrowUp' && c.caretAtStart && (c.empty || c.browsingHistory)) return 'history-prev';
  if (e.key === 'ArrowDown' && c.browsingHistory && c.caretAtEnd) return 'history-next';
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
    .filter((m) => m.role === 'user')
    .map((m) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n'))
    .filter((t) => t.trim().length > 0)
    .slice(-limit);
}
