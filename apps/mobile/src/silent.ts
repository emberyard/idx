import { useEffect } from 'react';
import { create } from 'zustand';
import type { Connection } from '@idx/phone-core';
import { PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import { SUPERVISOR } from '@idx/protocol/config-supervisor';
import { superviseChat } from '@idx/protocol/supervisor';
import { useApp } from './store';

/**
 * ticket 1929: working chats that have gone silent, listed under Needs you as on the Mac. The Mac does not tell a phone, so the phone asks the
 * same question with the same rule (`superviseChat`, its default time) of what it may already read: only for a working chat whose row has not
 * moved for that long, and a step still running is not silence.
 */
export const useSilent = create<{ by: ReadonlyMap<string, number> }>(() => ({ by: new Map() }));
const AFTER_MS = SUPERVISOR.rules.stuck.defaultValue * 60_000;
/** "Wait": not said again until then. */
const waited = new Map<string, number>();

const put = (next: ReadonlyMap<string, number>): void => {
  const { by } = useSilent.getState();
  if (next.size === by.size && [...next].every(([id, at]) => by.get(id) === at)) return;
  useSilent.setState({ by: next });
};
export function hushSilent(id: string, forMs: number = SUPERVISOR.waitMs): void {
  waited.set(id, Date.now() + forMs);
  put(new Map([...useSilent.getState().by].filter(([x]) => x !== id)));
}

export async function lookForSilent(conn: Connection, now: number = Date.now()): Promise<void> {
  const app = useApp.getState();
  if (app.conn !== 'online') return;
  // A chat in a terminal is judged from its output on the Mac: there is no quiet clock to read, so it is never silent.
  const suspects = Object.values(app.sessions).filter((x) => x.status === 'working' && !x.archived && x.kind !== 'shell' && !x.handoff && now - x.lastEventAt >= AFTER_MS && (waited.get(x.id) ?? 0) <= now);
  const found = await Promise.all(suspects.map(async (x): Promise<[string, number] | null> => {
    const r = await conn.call('session.messages', { id: x.id, limit: PHONE_REMOTE.app.pageSize }).catch(() => null);
    if (!r) { const was = useSilent.getState().by.get(x.id); return was === undefined ? null : [x.id, was]; }
    const { flags, stats } = superviseChat({ sessionId: x.id, who: x.kind, working: true, messages: r.messages, lastEventAt: x.lastEventAt, budgetUsd: null, off: [], limits: {}, now });
    return flags.some((f) => f.rule === 'stuck') ? [x.id, stats.lastProgressAt ?? x.lastEventAt] : null;
  }));
  put(new Map(found.filter((f): f is [string, number] => f !== null)));
}

/** Looks while the list is on screen: at once, then once a minute. */
export function useSilentWatch(conn: Connection | undefined): void {
  const online = useApp((x) => x.conn === 'online');
  useEffect(() => {
    if (!conn || !online) return undefined;
    void lookForSilent(conn);
    const t = setInterval(() => void lookForSilent(conn), UNITS.minuteMs);
    return () => clearInterval(t);
  }, [conn, online]);
}
