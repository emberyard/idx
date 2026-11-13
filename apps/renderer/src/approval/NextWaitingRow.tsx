import { shortcutInfo } from '#config';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { useEffect, useRef, useState } from 'react';
import { EMPTY_PERMISSIONS } from '../store/store';
import { useActions, useIdx } from '../store/context';
import { useNeedsYouList } from '../store/attention';
import { sessionLabel } from '../store/selectors';
import { Button, Card, Kbd } from '../ui';

/**
 * ticket 1163: where the approval card was, once the chat's last request is answered and another chat still waits: one row, "Next: <chat>
 * needs you", how many more, and Open (⌘⇧U). It never opens by itself (same rule as the phone's NextWaiting). Shown only after an
 * answer was given here, never just because other chats wait.
 */
export function NextWaitingRow({ sessionId }: { sessionId: string }) {
  const actions = useActions();
  const pending = useIdx((s) => (s.permissions[sessionId] ?? EMPTY_PERMISSIONS).length);
  const list = useNeedsYouList();
  const [answered, setAnswered] = useState(false);
  const before = useRef(pending);
  useEffect(() => {
    if (before.current > 0 && pending === 0) setAnswered(true);
    if (pending > 0) setAnswered(false);
    before.current = pending;
  }, [pending]);
  if (!answered || pending > 0) return null;
  const others = list.filter((w) => w.sessionId !== sessionId);
  if (others.length === 0) return null;
  // The same order as ⌘⇧U: the next one after this chat in the oldest-first list, else the first.
  const at = list.findIndex((w) => w.sessionId === sessionId);
  const next = (at >= 0 ? list.slice(at + 1).find((w) => w.sessionId !== sessionId) : undefined) ?? others[0]!;
  const more = others.length - 1;
  const keys = shortcutInfo('attention.next').keys[0] ?? '';
  const line = APPROVAL_FLOW.copy.nextLine(sessionLabel(next.session));
  return (
    <Card variant="raised" size="sm" data-testid="next-waiting" role="status" className="flex min-w-0 items-center gap-2">
      <span className="min-w-0 flex-1 truncate text-sm text-foreground" title={line}>{line}</span>
      {more > 0 ? <span data-testid="next-waiting-more" className="shrink-0 text-sm text-muted-foreground">{APPROVAL_FLOW.copy.more(more)}</span> : null}
      <Button size="sm" variant="secondary" data-testid="next-waiting-open" onClick={() => actions.jumpToNextAttention()}>{APPROVAL_FLOW.copy.open} <Kbd keys={keys} /></Button>
    </Card>
  );
}
