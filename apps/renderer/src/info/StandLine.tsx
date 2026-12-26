import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { CircleAlert } from 'lucide-react';
import { useMemo } from 'react';
import { recapState } from '../chat/RecapCard';
import type { TimelineItem } from '../chat/timeline';
import { useChatFacts } from '../details/useChatItems';
import { isBlocker } from '../store/turn';
import { useIdx } from '../store/context';
import { useTurn } from '../store/useTurn';

/** What failed in the chat's last answer, by the rules of its result block; for tests also the count and the names the run printed. */
export function failedIn(items: readonly TimelineItem[]): string[] {
  // The answer to the newest message: an older one says nothing about a turn that was stopped after it.
  const answer = items.findLast((i) => i.kind === 'user' || (i.kind === 'text' && i.answer !== undefined));
  if (answer?.kind !== 'text' || !answer.answer?.checks) return [];
  const { checks, failedTests } = answer.answer.checks;
  return checks.filter((c) => !c.ok).map((c) => (c.id === 'tests' && failedTests ? CALM_SCREEN.copy.checkFailedWith(c.label, failedTests) : CALM_SCREEN.copy.checkFailed(c.label)));
}

/**
 * ticket 2049: Overview's first line: the chat's last answer is there, and what failed in it. A chat at work, one that waits (its card says it) and one
 * that stopped with an error (said above the tabs) have no such line. How it ended is said only where that is known.
 */
export function StandLine({ sessionId }: { sessionId: string }) {
  const items = useChatFacts(sessionId);
  const status = useIdx((s) => s.sessions[sessionId]?.status);
  const turn = useTurn(sessionId);
  const failed = useMemo(() => failedIn(items), [items]);
  if (status === 'working' || status === 'error' || (turn && isBlocker(turn))) return null;
  // A check that failed does not say that the answer finished: a stopped or cut-off one can have it too.
  const word = recapState(turn);
  if (word === null && failed.length === 0) return null;
  return (
    <div data-info-stand className="flex flex-col gap-1 py-1 type-ui text-foreground">
      {word === null ? null : <span>{word}</span>}
      {failed.map((f) => <span key={f} data-info-failed className="flex min-w-0 items-start gap-1.5 text-danger-text"><CircleAlert aria-hidden className="mt-0.5 size-icon-sm shrink-0" /><span className="min-w-0 wrap-anywhere">{f}</span></span>)}
    </div>
  );
}
