import { measuredDuration, measuredTitle } from '@idx/protocol/measured';
import { useEffect, useState } from 'react';
import { MODELS, TURN_ACTUALS } from '#config';
import type { ChatMeasured, Message } from '../host/rpc';
import { cn } from '../lib/cn';
import { useClient, useIdx } from '../store/context';
import { useMetered } from './usage';

/** The id of the newest turn summary loaded for a chat (a `worked` / `usage` row): it changes once per finished turn. */
export function lastSummaryId(messages: readonly Message[] | undefined): string {
  if (!messages) return '';
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === 'system' && m.parts.some((p) => p.type === 'worked' || p.type === 'usage')) return m.id;
  }
  return '';
}

/**
 * ticket 662: the chat's total on the app's own clock ("Worked 1h 2m") in the chat header; the hover text has the turns, steps, tokens and
 * cost where the CLI reported them, the last turn, and the CLI's own time beside the app's when it gives one. Read from the host (every
 * stored turn, not only the loaded page) once per finished turn. Nothing shows before the first turn ends.
 */
export function MeasuredChip({ sessionId, className }: { sessionId: string; className?: string | undefined }) {
  const client = useClient();
  const turnKey = useIdx((s) => lastSummaryId(s.messages[sessionId]));
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  const metered = useMetered(sessionId); // ticket 693 / ticket 147: a dollar figure only for an account billed per token
  const [m, setM] = useState<ChatMeasured | null>(null);
  useEffect(() => {
    if (turnKey === '') { setM(null); return; }
    let live = true;
    client.call('session.measured', { sessionId }).then((r) => { if (live) setM(r); }, () => undefined);
    return () => { live = false; };
  }, [client, sessionId, turnKey]);
  if (!m || m.turns === 0) return null;
  const cli = kind !== undefined && Object.hasOwn(MODELS.providerLabel, kind) ? MODELS.providerLabel[kind as keyof typeof MODELS.providerLabel] : undefined;
  return (
    <span data-testid="chat-measured" className={cn('tabular-nums', className)} title={measuredTitle(m, cli, { metered })}>
      {TURN_ACTUALS.measured.chip(measuredDuration(m.ms))}
    </span>
  );
}
