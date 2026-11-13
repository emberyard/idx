import { AUTO_PARK, DAY_MS, PUT_AWAY } from '#config';
import type { MergedChat } from '@idx/protocol/schemas';
import { useEffect, useRef, useState } from 'react';
import type { Session } from '../host/rpc';
import { useClient, useIdx } from '../store/context';
import { isSimpler, labs, useLab } from '../store/labs';
import { putAwayMany } from '../store/putAway';
import type { HostClient } from '../host/rpc';
import { waitingChats } from '../store/needsYou';
import { usePrefs } from '../theme/prefs';
import { toast } from '../ui';
import type { TurnMark } from '../store/turnMarks';

/*
 * ticket 705 O4, Labs ▸ Auto-park old chats (`chats.auto-park`): a chat folds into the existing "N parked chats" row on its own after
 * `AUTO_PARK.idleDays` without activity, or once it merged its own pull request and went quiet. Never a chat that works, waits on
 * you, is flagged (Come back to this), pinned, snoozed or in front. Nothing is archived, stopped or deleted (same `prefs.parked` as
 * "Done with this"). Any activity after the park brings it back. A chat brought back by hand or by Undo is not parked again until it
 * has new activity (`prefs.autoParkStamps`: chat id -> the time auto-park parked it).
 */

const activityOf = (x: Pick<Session, 'lastActivityAt' | 'lastEventAt'>): number => x.lastActivityAt ?? x.lastEventAt;

export interface AutoParkInput {
  sessions: readonly Session[];
  blocked: ReadonlySet<string>;
  parked: Readonly<Record<string, number>>;
  marks: Readonly<Record<string, TurnMark>>;
  snoozed: ReadonlySet<string>;
  stamps: Readonly<Record<string, number>>;
  merged: ReadonlyMap<string, number>;
  /** Chats in front of a window or column: never folded under the reader. */
  keep: ReadonlySet<string>;
  allows: (projectId: string) => boolean;
  now: number;
}
export interface AutoParkPick { id: string; reason: 'idle' | 'merged' }

/** Which chats the rule would park now. Pure. */
export function autoParkCandidates(i: AutoParkInput): AutoParkPick[] {
  const out: AutoParkPick[] = [];
  for (const x of i.sessions) {
    if (x.archived || x.kind === 'shell' || x.pinned || i.parked[x.id] !== undefined || x.status === 'working' || i.blocked.has(x.id)) continue;
    if (i.marks[x.id]?.flagAt !== undefined || i.snoozed.has(x.id) || i.keep.has(x.id) || !i.allows(x.projectId)) continue;
    const at = activityOf(x);
    const stamp = i.stamps[x.id];
    if (stamp !== undefined && at <= stamp) continue; // brought back since: wait for new activity
    const mergedAt = i.merged.get(x.id);
    if (at < i.now - AUTO_PARK.idleDays * DAY_MS) out.push({ id: x.id, reason: 'idle' });
    else if (mergedAt !== undefined && at <= mergedAt + AUTO_PARK.mergedQuietMs && i.now - at >= AUTO_PARK.mergedQuietMs) out.push({ id: x.id, reason: 'merged' });
  }
  return out;
}

/** Auto-parked chats with activity after their park: back in their list. Pure. A chat parked by hand (another time) is left alone. */
export function autoUnparkOnActivity(parked: Readonly<Record<string, number>>, stamps: Readonly<Record<string, number>>, sessions: Readonly<Record<string, Session | undefined>>): string[] {
  return Object.keys(parked).filter((id) => {
    const s = sessions[id];
    return s !== undefined && stamps[id] === parked[id] && activityOf(s) > parked[id]!;
  });
}

/** Everything the rule reads, from this window's store. `merged` comes from the host (`session.mergedPrs`). */
export function useAutoParkInput(merged: ReadonlyMap<string, number> | null, allows: (projectId: string) => boolean): () => AutoParkInput {
  const sessions = useIdx((s) => s.sessions);
  const attention = useIdx((s) => s.attention);
  const permissions = useIdx((s) => s.permissions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const snoozes = useIdx((s) => s.snoozes);
  const front = useIdx((s) => s.activeSessionByProject);
  const parked = usePrefs((p) => p.parked);
  const marks = usePrefs((p) => p.turnMarks);
  const stamps = usePrefs((p) => p.autoParkStamps);
  return () => ({
    sessions: Object.values(sessions).filter((x) => !pendingArchive[x.id]),
    blocked: new Set(waitingChats({ sessions, attention, permissions, pendingArchive }).map((w) => w.sessionId)),
    parked, marks, stamps, merged: merged ?? new Map(), allows,
    snoozed: new Set(Object.keys(snoozes)),
    keep: new Set(Object.values(front).filter((v): v is string => typeof v === 'string')),
    now: Date.now(),
  });
}

/** The host's merged-PR chats while the switch allows anything (re-read every `AUTO_PARK.checkMs`). */
export function useMergedChats(active: boolean): ReadonlyMap<string, number> | null {
  const client = useClient();
  // null until the host has answered once: a preview or a park never counts without the merged chats.
  const [merged, setMerged] = useState<ReadonlyMap<string, number> | null>(null);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    const read = () => client.call('session.mergedPrs', {}).then(
      (r: MergedChat[]) => { if (alive) setMerged(new Map((Array.isArray(r) ? r : []).map((m) => [m.sessionId, m.mergedAt]))); },
      () => { if (alive) setMerged((m) => m ?? new Map()); }, // unreachable: idle chats only, never a guess about merges
    );
    void read();
    const t = window.setInterval(() => void read(), AUTO_PARK.checkMs);
    return () => { alive = false; window.clearInterval(t); };
  }, [active, client]);
  return merged;
}

/** One per window (the sidebar). Off = does nothing at once; Limited = only the chosen projects. Parks idempotently; the window that parked shows the toast. */
export function useAutoPark(): void {
  const client = useClient();
  const lab = useLab(AUTO_PARK.labId);
  const active = lab.state !== 'off';
  const merged = useMergedChats(active);
  const input = useAutoParkInput(merged, (projectId) => labs.allows(AUTO_PARK.labId, { projectId }));
  const parked = usePrefs((p) => p.parked);
  const stamps = usePrefs((p) => p.autoParkStamps);
  const sessions = useIdx((s) => s.sessions);
  const [tick, setTick] = useState(0);
  useEffect(() => { if (!active) return; const t = window.setInterval(() => setTick((n) => n + 1), AUTO_PARK.checkMs); return () => window.clearInterval(t); }, [active]);
  const latest = useRef(input);
  latest.current = input;
  // Comes back on activity (also while the switch is Off: Off never leaves a chat folded that has moved on).
  useEffect(() => {
    const back = autoUnparkOnActivity(parked, stamps, sessions);
    if (back.length === 0) return;
    const next = { ...usePrefs.getState().parked };
    for (const id of back) delete next[id];
    usePrefs.getState().update({ parked: next });
  }, [parked, stamps, sessions]);
  useEffect(() => {
    if (!active || merged === null) return;
    const t = window.setTimeout(() => {
      // Asked again at the moment of acting (the switch may have moved).
      if (labs.get(AUTO_PARK.labId) === 'off') return;
      const picks = autoParkCandidates(latest.current());
      if (picks.length > 0) parkNow(picks.map((p) => p.id), client);
    }, AUTO_PARK.settleMs);
    return () => window.clearTimeout(t);
  }, [active, tick, merged, sessions, lab.state, lab.row?.projects]); // eslint-disable-line react-hooks/exhaustive-deps
}

function parkNow(ids: readonly string[], client: Pick<HostClient, 'call'>): void {
  const { parked, autoParkStamps, update } = usePrefs.getState();
  const fresh = ids.filter((id) => parked[id] === undefined);
  if (fresh.length === 0) return;
  const at = Date.now();
  // ticket 737 (Simpler layout): the same rule puts the chats away (until they reply); the stamps still keep a chat you brought back from going again.
  if (isSimpler()) {
    const nextStamps = { ...autoParkStamps };
    for (const id of fresh) nextStamps[id] = at;
    update({ autoParkStamps: nextStamps });
    void putAwayMany(client, fresh, PUT_AWAY.copy.autoPutAway(fresh.length));
    return;
  }
  const nextParked = { ...parked };
  const nextStamps = { ...autoParkStamps };
  for (const id of fresh) { nextParked[id] = at; nextStamps[id] = at; }
  update({ parked: nextParked, autoParkStamps: nextStamps });
  // Only the window that parked them says so (another window finds nothing new to park), so there is one toast.
  // Undo drops only the park times this pass wrote. Putting the old map back would erase a park that happened after the toast.
  toast({
    title: AUTO_PARK.copy.parked(fresh.length),
    action: {
      label: AUTO_PARK.copy.undo,
      onClick: () => {
        const next = { ...usePrefs.getState().parked };
        let changed = false;
        for (const id of fresh) if (next[id] === at) { delete next[id]; changed = true; }
        if (changed) usePrefs.getState().update({ parked: next });
      },
    },
  });
}
