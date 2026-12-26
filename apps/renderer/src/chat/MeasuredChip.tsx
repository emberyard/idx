import { chatClockLabel, chatClockShort, chatWallMs, measuredDuration, measuredTitle, openTurnStartedAt } from '@idx/protocol/measured';
import { useEffect, useState } from 'react';
import { MODELS, RENDERER, TIME_LEDGER, TURN_ACTUALS } from '#config';
import type { ChatMeasured, Message, TimeSessionTotals, HostClient } from '../host/rpc';
import { cn } from '../lib/cn';
import { Tooltip } from '../ui';
import { useNow } from '../lib/useNow';
import { useClient, useIdx } from '../store/context';
import { waitCauseOf } from '../store/needsYou';
import { useMetered } from './usage';
import { useResync } from '../store/resync';

/** The id of the newest turn summary loaded for a chat (a `worked` / `usage` row): it changes once per finished turn. */
export function lastSummaryId(messages: readonly Message[] | undefined): string {
  if (!messages) return '';
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === 'system' && m.parts.some((p) => p.type === 'worked' || p.type === 'usage')) return m.id;
  }
  return '';
}

const asking = new WeakMap<HostClient, Map<string, Promise<ChatMeasured>>>();
/** The header and the chip ask in the same moment about the same finished turn: one request answers both. Nothing is kept after it. */
export function readMeasured(client: HostClient, sessionId: string, turnKey: string): Promise<ChatMeasured> {
  let open = asking.get(client);
  if (!open) asking.set(client, (open = new Map()));
  const key = `${sessionId}\n${turnKey}`;
  let p = open.get(key);
  if (!p) {
    p = client.call('session.measured', { sessionId });
    open.set(key, p);
    const done = () => { open.delete(key); };
    p.then(done, done);
  }
  return p;
}

/**
 * ticket 662 / ticket 755: the one clock in the chat header ("Worked 1h 2m", or "Working for 1m 5s" while a turn is open).
 * The hover text has the turns, steps, tokens and cost where the CLI reported them. Read from the host once per finished turn.
 */
export function MeasuredChip({ sessionId, className, withSteps = false }: { sessionId: string; className?: string | undefined; /** ticket 1570: the header adds the step count after the time ("Worked 12m · 34 steps"). */ withSteps?: boolean }) {
  const client = useClient();
  const turnKey = useIdx((s) => lastSummaryId(s.messages[sessionId]));
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  const status = useIdx((s) => s.sessions[sessionId]?.status);
  const startedAt = useIdx((s) => openTurnStartedAt(s.messages[sessionId] ?? []));
  const metered = useMetered(sessionId); // ticket 693 / ticket 147: a dollar figure only for an account billed per token
  const [m, setM] = useState<ChatMeasured | null>(null);
  const [time, setTime] = useState<TimeSessionTotals | null>(null);
  // ticket 755: the header is the one clock. It runs while this chat is working, then settles to the stored wall time.
  // ticket 755: while the chat waits on you (the Needs you rule, not the raw status) it shows the time so far as "Worked", never "Working for"
  // next to Needs you; a status left behind with nothing to act on does not keep a clock running for hours.
  const waiting = useIdx((s) => { const x = s.sessions[sessionId]; return x !== undefined && waitCauseOf(s, x) !== null; });
  const open = status === 'working' || waiting;
  const sync = useResync('measured-chip');
  useEffect(() => {
    if (turnKey === '') { setM(null); return; }
    let live = true;
    readMeasured(client, sessionId, turnKey).then((r) => { if (live) setM(r); }, () => undefined);
    return () => { live = false; };
  }, [client, sessionId, turnKey, sync]);
  // ticket 732: one quiet line from the time ledger in the hover text, read when the pointer arrives (never on a timer).
  const readTime = () => { client.call('time.session', { sessionId }).then(setTime, () => undefined); };
  const running = open && startedAt !== null;
  if ((!m || m.turns === 0) && !running) return null;
  const cli = kind !== undefined && Object.hasOwn(MODELS.providerLabel, kind) ? MODELS.providerLabel[kind as keyof typeof MODELS.providerLabel] : undefined;
  // ticket 1832: the chip is the quiet "4h 23m · 504 steps"; the hover opens with the full sentence.
  const full = m && m.turns > 0 ? chatClockLabel(m.ms, false) + (m.steps > 0 ? ` \u00b7 ${TURN_ACTUALS.measured.steps(m.steps)}` : '') : null;
  const title = m && m.turns > 0 ? [full, measuredTitle(m, cli, { metered }), timeLine(time)].filter(Boolean).join('\n') : undefined;
  // A live clock has its own phrase tooltip on the duration. That sits on top, as the native title did, so the stats tip does not also open.
  const liveClock = running && !waiting;
  const chip = (
    <span data-testid="chat-measured" className={cn('inline-flex h-control-sm items-center whitespace-nowrap px-1.5 tabular-nums', className)} {...(title ? { 'aria-description': title } : {})} onPointerEnter={readTime} onFocus={readTime}>
      {running ? <OpenClock finishedMs={m?.ms ?? 0} startedAt={startedAt} live={!waiting} /> : chatClockShort(m?.ms ?? 0)}{withSteps && m && m.steps > 0 ? ` \u00b7 ${TURN_ACTUALS.measured.steps(m.steps)}` : null}
    </span>
  );
  return title && !liveClock ? <Tooltip label={title}>{chip}</Tooltip> : chip;
}

/** Ticks only while the turn is open, so an idle chat does not re-render on the clock. */
function OpenClock({ finishedMs, startedAt, live }: { finishedMs: number; startedAt: number; live: boolean }) {
  const now = useNow(RENDERER.clockTickMs);
  const ms = chatWallMs(finishedMs, { startedAt, now });
  const full = chatClockLabel(ms, live);
  // The open fold already says Working. The header keeps the duration, and the full phrase for a pointer and a screen reader.
  if (!live) return chatClockShort(ms);
  return <Tooltip label={full}><span aria-label={full}>{measuredDuration(ms)}</span></Tooltip>;
}

/** ticket 732: "Time ledger: you 42m · agent 1h 10m · waited on you 18m" (null until read; nothing recorded says so). */
export function timeLine(t: TimeSessionTotals | null): string | null {
  if (!t) return null;
  if (t.focus + t.agent + t.wait === 0) return TIME_LEDGER.copy.headerNone;
  return TIME_LEDGER.copy.headerLine(measuredDuration(t.focus), measuredDuration(t.agent), measuredDuration(t.wait));
}
