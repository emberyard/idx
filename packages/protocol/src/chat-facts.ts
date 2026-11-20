import { CHAT_PROCESSES, NEEDS_YOU } from './config.js';
import { HOME_PAGE } from './config-home.js';

/**
 * One reading of a chat for every surface: phase, the attention count, the stored title, and list order.
 * Sidebar, Inbox, the header, Diagnostics, the window title and badges all call this. None of them invent a second rule.
 */

export type ChatPhase = 'needs_you' | 'working' | 'failed' | 'done' | 'idle';

/** Where a chat is filed. Failed stays inside Needs you (labelled there). A queued send is Working. Done is finished work only. */
export type InboxGroup = 'needs_you' | 'working' | 'done' | 'quiet';

export function chatPhase(input: {
  status?: string | null;
  /** Urgent wait, when the chat is not working. `error` is a failure. */
  waitCause?: string | null;
  queued?: boolean;
  outcome?: 'done' | 'failed' | null;
}): ChatPhase {
  if (input.status === 'working' || input.queued) return 'working';
  if (input.waitCause === 'error' || input.status === 'error' || input.outcome === 'failed') return 'failed';
  if (input.waitCause || input.status === 'needs_you') return 'needs_you';
  if (input.status === 'done' || input.outcome === 'done') return 'done';
  return 'idle';
}

export function inboxGroup(phase: ChatPhase): InboxGroup {
  if (phase === 'failed' || phase === 'needs_you') return 'needs_you';
  if (phase === 'working') return 'working';
  if (phase === 'done') return 'done';
  return 'quiet';
}

/** The Inbox counts line. The needs-you number includes failed chats. The title names them. Working and done stay the same words. */
export function inboxCounts(needs: number, failed: number, working: number, done: number): string {
  const rest = HOME_PAGE.copy.counts(0, working, done, 0).slice('Nothing needs you'.length);
  const head = needs <= 0 ? 'Nothing needs you' : attentionBadge(needs, failed).title;
  return head + rest;
}

/** One badge. `total` already includes failed chats. The title names the failures; the number is still one number. */
export function attentionBadge(total: number, failed: number): { count: number; label: string; title: string } {
  const count = Math.max(0, total);
  const label = count === 0 ? NEEDS_YOU.nothing : NEEDS_YOU.count(count);
  const failedNote = failed <= 0 ? '' : failed === 1 ? ', 1 failed' : `, ${failed} failed`;
  return { count, label, title: `${label}${failedNote}` };
}

/** The name a chat keeps. Never a message, never a fresh derivation. Blank falls back to `fallback`. */
export function storedTitle(title: string | null | undefined, fallback: string): string {
  const t = (title ?? '').trim();
  return t || fallback;
}

/** 01, 02, … 10. Activity order stays the caller's job; this is only the tie. */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/** Health row. "Live process" is a CLI process. "Working" is the chat's own status. They are named apart on purpose. */
export function chatHealthLine(s: { live: number; working: number; total: number }): string {
  return CHAT_PROCESSES.health(s.live, s.working, s.total);
}

/**
 * Home's missing-CLI banner. A check that failed is real when no chat of that CLI is already on screen.
 * Chats that exist mean the CLI has been used; the send path still reports a later failure.
 */
export function showMissingCliBanner(checkFailed: boolean, liveChatsOfThatCli: number): boolean {
  return checkFailed && liveChatsOfThatCli === 0;
}
