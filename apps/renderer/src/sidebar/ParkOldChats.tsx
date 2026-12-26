import { CHAT_LIST, CLOSE_MANY, DAY_MS } from '#config';
import { useMemo, useRef, useState } from 'react';
import { useClient, useIdx } from '../store/context';
import { archiveMany } from '../store/putAway';
import { waitingChats } from '../store/needsYou';
import { isListedProject, isQuickChat, placeOf, sessionLabel } from '../store/selectors';
import { useIdleRuns } from '../store/idleHide';
import { usePrefs } from '../theme/prefs';
import { Button, Dialog, Tabs } from '../ui';
import { parkCandidates } from './park';

/**
 * ticket 617 bulk park: "Park chats not used for…" (the Open projects list menu). Pick the days, see what would be parked (count and names),
 * confirm; the toast can undo it. Every project by default, or only those this window lists (ticket 1967); never pinned, working or waiting
 * ones, or ones with a live helper or background task. Nothing is deleted.
 */
export function ParkOldChats({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const C = CHAT_LIST.copy;
  const [days, setDays] = useState<number>(CHAT_LIST.parkDays[0]);
  const [scope, setScope] = useState<'all' | 'window'>('all');
  const busy = useIdleRuns((x) => x.busy);
  const sessions = useIdx((s) => s.sessions);
  const attention = useIdx((s) => s.attention);
  const permissions = useIdx((s) => s.permissions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const projects = useIdx((s) => s.projects);
  const here = useIdx((s) => s.windowProjectIds);
  const parked = usePrefs((p) => p.parked);
  const snoozes = useIdx((s) => s.snoozes);
  const client = useClient();
  const confirm = useRef<HTMLButtonElement>(null);
  // The clock is read when the dialog opens or the days change, not on every render.
  const now = useMemo(() => Date.now(), [open, days]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => {
    if (!open) return [];
    const blocked = new Set(waitingChats({ sessions, attention, permissions, pendingArchive }).map((w) => w.sessionId));
    // Archiving stops a chat: one whose helper or background task still runs is left alone.
    for (const id of busy ?? []) blocked.add(id);
    // Listed projects (all of them, or only those open in this window) plus the chats with no project (they live in their own sandbox projects).
    const ids = new Set(Object.values(projects).filter((p) => !p.archived && (isQuickChat(p) || (isListedProject(p) && (scope === 'all' || here.includes(p.id))))).map((p) => p.id));
    return parkCandidates(Object.values(sessions).filter((x) => !pendingArchive[x.id] && !snoozes[x.id]), blocked, parked, ids, days, now, DAY_MS);
  }, [open, sessions, attention, permissions, pendingArchive, projects, here, parked, days, now, snoozes, scope, busy]);
  const shown = list.slice(0, CHAT_LIST.parkPreview);
  const places = new Map<string, number>();
  for (const x of list) { const place = placeOf(projects[x.projectId]); places.set(place, (places.get(place) ?? 0) + 1); }
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={C.parkTitle} description={C.parkNote} initialFocusRef={confirm}>
      <div className="flex flex-col gap-3 p-4" data-park-old>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{C.parkDaysLabel}</span>
          <Tabs label={C.parkDaysLabel} value={String(days)} onValueChange={(v) => setDays(Number(v))}
            items={[...CHAT_LIST.parkDays].sort((a, b) => a - b).map((d) => ({ value: String(d), label: C.parkDays(d) }))} />
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{C.parkScopeLabel}</span>
          <Tabs label={C.parkScopeLabel} value={scope} onValueChange={(v) => setScope(v === 'window' ? 'window' : 'all')}
            items={[{ value: 'all', label: C.parkScope.all }, { value: 'window', label: C.parkScope.window }]} />
        </div>
        <p className="text-sm" data-park-count={list.length}>{C.parkPreview(list.length)}</p>
        {places.size > 1 ? <p className="text-sm text-muted-foreground" data-park-places>{[...places].sort((a, b) => b[1] - a[1]).map(([place, n]) => C.parkPlace(place, n)).join(', ')}</p> : null}
        {shown.length > 0 ? (
          <ul className="flex flex-col gap-0.5 text-sm text-muted-foreground">
            {shown.map((x) => <li key={x.id} className="truncate">{sessionLabel(x)} <span className="opacity-70">· {placeOf(projects[x.projectId])}</span></li>)}
            {list.length > shown.length ? <li className="opacity-70">{C.parkMore(list.length - shown.length)}</li> : null}
          </ul>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>{C.cancel}</Button>
          <Button variant="primary" ref={confirm} data-park-confirm disabled={list.length === 0} onClick={() => { const ids = list.map((x) => x.id); void archiveMany(client, ids, CLOSE_MANY.copy.archivedMany(ids.length)); onOpenChange(false); }}>{C.parkConfirm(list.length)}</Button>
        </div>
      </div>
    </Dialog>
  );
}
