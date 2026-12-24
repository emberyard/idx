import { GOAL } from '@idx/protocol/config-goal';
import { Target } from 'lucide-react';
import { useMemo } from 'react';
import type { Message } from '../host/rpc';
import { Tooltip } from '../ui';
import { useMessageFacts } from './useMessageFacts';

/** The condition the chat still works towards: the newest goal row says set or not yet, and no `/clear` came after it. */
export function activeGoal(messages: readonly Message[]): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    for (const p of messages[i]!.parts) {
      if (p.type !== 'notice') continue;
      if (p.cleared) return null;
      if (p.goal) return p.goal.state === 'set' || p.goal.state === 'progress' ? p.goal.condition : null;
    }
  }
  return null;
}

/** ticket 1888: the chat's active `/goal`, one quiet line of Details Overview (the live line has it in its hover). */
export function GoalLine({ sessionId }: { sessionId: string }) {
  const messages = useMessageFacts(sessionId);
  const goal = useMemo(() => activeGoal(messages), [messages]);
  if (goal === null) return null;
  return (
    <Tooltip label={goal}>
      <div data-info-goal className="flex min-w-0 items-start gap-2 pb-3 type-meta text-muted-foreground">
        <Target aria-hidden className="mt-0.5 size-icon-sm shrink-0" />
        <p className="line-clamp-2 min-w-0 wrap-anywhere">{GOAL.copy.card(goal)}</p>
      </div>
    </Tooltip>
  );
}
