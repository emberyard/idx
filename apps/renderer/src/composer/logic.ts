import { keysFor, shortcutInfo } from '#config';
import type { Message } from '../host/rpc';
import { matchShortcut } from '../keys/shortcuts';

export type KeyIntent = 'send' | 'queue' | 'now' | 'redirect' | 'history-prev' | 'history-next' | 'none';
export interface KeyCtx {
  working: boolean; menuOpen: boolean; caretAtStart: boolean; caretAtEnd: boolean; empty: boolean; browsingHistory: boolean;
  /** Ticket 350: the caret is on the first / last visual row (a wrapped line counts); history steps from there, like the CLI. Default: the very start / end. */
  firstRow?: boolean; lastRow?: boolean;
}

export function keyIntent(e: { key: string; shiftKey: boolean; metaKey: boolean; isComposing: boolean; ctrlKey?: boolean; altKey?: boolean; code?: string }, c: KeyCtx): KeyIntent {
  if (e.isComposing || c.menuOpen) return 'none';
  const ev = { key: e.key, shiftKey: e.shiftKey, metaKey: e.metaKey, altKey: e.altKey ?? false, ctrlKey: e.ctrlKey ?? false, ...(e.code !== undefined ? { code: e.code } : {}) };
  const hist = shortcutInfo('composer.history').keys;
  if (e.key === 'Enter' && !e.shiftKey) {
    // Extra modifiers keep the old meaning (meta wins, then ctrl). The plain chords are the table's.
    if (matchShortcut(ev, keysFor('composer.redirect')) || (e.metaKey && (e.ctrlKey === true || e.altKey === true))) return c.working ? 'redirect' : 'send';
    // ticket 199: ⌃↵ is the claude CLI's own "send now" key; on an idle chat it is just Send.
    if (matchShortcut(ev, keysFor('composer.sendNow')) || (e.ctrlKey === true && e.altKey === true)) return c.working ? 'now' : 'send';
    if (matchShortcut(ev, keysFor('composer.send')) || e.altKey === true) return c.working ? 'queue' : 'send';
  }
  if (matchShortcut(ev, keysFor('composer.newline'))) return 'none';
  const up = matchShortcut(ev, hist[0] ?? '') || (e.key === 'ArrowUp' && (e.shiftKey || e.metaKey || e.altKey === true || e.ctrlKey === true));
  const down = matchShortcut(ev, hist[1] ?? '') || (e.key === 'ArrowDown' && (e.shiftKey || e.metaKey || e.altKey === true || e.ctrlKey === true));
  if (up && (c.firstRow ?? c.caretAtStart) && (c.empty || c.browsingHistory)) return 'history-prev';
  if (down && c.browsingHistory && (c.lastRow ?? c.caretAtEnd)) return 'history-next';
  return 'none';
}

/** `at`: the recalled prompt itself. ticket 1989: older ones can arrive while walking, so the place is found by it, not by number. */
export interface HistoryState { index: number | null; draft: string; at?: string }
export const HISTORY_IDLE: HistoryState = { index: null, draft: '' };

export function historyStep(s: HistoryState, dir: 'prev' | 'next', prompts: readonly string[], current: string): { state: HistoryState; text: string } {
  const found = s.at === undefined ? -1 : prompts.lastIndexOf(s.at);
  const here = s.index === null ? null : found >= 0 ? found : s.index;
  const to = (index: number, draft: string) => {
    const at = prompts[index];
    return { state: { index, draft, ...(at === undefined ? {} : { at }) }, text: at ?? current };
  };
  if (dir === 'prev') {
    if (prompts.length === 0) return { state: s, text: current };
    return to(here === null ? prompts.length - 1 : Math.max(0, here - 1), here === null ? current : s.draft);
  }
  if (here === null) return { state: s, text: current };
  if (here + 1 >= prompts.length) return { state: HISTORY_IDLE, text: s.draft };
  return to(here + 1, s.draft);
}

/**
 * Stable while an assistant reply streams. Composer history only changes when a user line or a `!` command
 * changes, so a token delta must not subscribe the input to the whole transcript.
 */
export function historySig(messages: readonly Message[] | undefined): string {
  if (!messages || messages.length === 0) return '0';
  let n = 0;
  let chars = 0;
  let last = '';
  for (const m of messages) {
    if (m.role === 'user') {
      n += 1;
      last = m.id;
      for (const p of m.parts) if (p.type === 'text') chars += p.text.length;
    } else if (m.role === 'system') {
      const ran = m.parts.find((p) => p.type === 'shell');
      if (ran?.type === 'shell') { n += 1; last = m.id; chars += ran.command.length; }
    }
  }
  return `${messages.length}:${n}:${chars}:${last}`;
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
