import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { runsFromRows } from '@idx/protocol/check-runs';
import { turnChecks } from '@idx/protocol/spoken';
import { failedTests } from '@idx/protocol/tool-failure';
import { RECAP, WORDS } from '#config';
import { CircleAlert } from 'lucide-react';
import { useMemo } from 'react';
import { recapState } from '../chat/RecapCard';
import type { TimelineItem, ToolCall } from '../chat/timeline';
import { useChatFacts } from '../details/useChatItems';
import { allCalls } from '../details/itemKinds';
import { isBlocker } from '../store/turn';
import { useIdx } from '../store/context';
import { useTurn } from '../store/useTurn';

const isTestRun = (c: ToolCall): boolean => {
  const ran = turnChecks(runsFromRows([{ ts: 0, parts: [{ type: 'tool_use', id: c.id, name: c.name, input: c.input }, { type: 'tool_result', id: c.id, output: c.output ?? '', isError: c.isError }] }]));
  return [...ran.checks, ...ran.unproven].some((x) => x.id.split('+').includes('tests'));
};

/** What failed in the chat's last answer, by the rules of its result block; for tests also the count and the names the run printed. */
export function failedIn(items: readonly TimelineItem[]): string[] {
  // The answer to the newest message: an older one says nothing about a turn that was stopped after it.
  const answer = items.findLast((i) => i.kind === 'user' || (i.kind === 'text' && i.answer !== undefined));
  if (answer?.kind !== 'text' || !answer.answer?.checks) return [];
  const { checks, steps = [] } = answer.answer;
  return checks.checks.filter((c) => !c.ok).map((c) => {
    const run = c.id === 'tests' ? allCalls(steps.filter((s) => s.kind === 'work')).findLast((x) => isTestRun(x.call)) : undefined;
    const tests = run?.call.output ? failedTests(run.call.output) : null;
    return tests ? WORDS.result.testsFailed(tests.failed, tests.total, tests.names) : CALM_SCREEN.copy.checkFailed(c.label);
  });
}

/**
 * ticket 2049: Overview's first line: the chat's last answer is there, and what failed in it. A chat at work, one that waits (its card says it) and one
 * that stopped with an error (said above the tabs) have no such line.
 */
export function StandLine({ sessionId }: { sessionId: string }) {
  const items = useChatFacts(sessionId);
  const status = useIdx((s) => s.sessions[sessionId]?.status);
  const turn = useTurn(sessionId);
  const failed = useMemo(() => failedIn(items), [items]);
  if (status === 'working' || status === 'error' || (turn && isBlocker(turn))) return null;
  const word = failed.length > 0 ? RECAP.copy.finished : recapState(turn);
  if (word === null) return null;
  return (
    <div data-info-stand className="flex flex-col gap-1 py-1 type-ui text-foreground">
      <span>{word}</span>
      {failed.map((f) => <span key={f} data-info-failed className="flex min-w-0 items-start gap-1.5 text-danger-text"><CircleAlert aria-hidden className="mt-0.5 size-icon-sm shrink-0" /><span className="min-w-0 wrap-anywhere">{f}</span></span>)}
    </div>
  );
}
