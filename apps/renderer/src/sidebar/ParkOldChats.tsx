import { CHAT_LIST, DAY_MS, PUT_AWAY } from '#config';
import { useMemo, useRef, useState } from 'react';
import { useClient, useIdx } from '../store/context';
import { useSimpler } from '../store/labs';
import { putAwayMany } from '../store/putAway';
import { waitingChats } from '../store/needsYou';
import { isListedProject, isQuickChat, placeOf, sessionLabel } from '../store/selectors';
import { usePrefs } from '../theme/prefs';
import { Button, Dialog, Tabs } from '../ui';
import { parkCandidates, parkManyWithUndo } from './park';

/**
 * ticket 617 bulk park: "Park chats not used for…" (the Open projects list menu). Pick the days, see what would be parked (count and names),
 * confirm; the toast can undo it. Only chats in the projects this window lists, never pinned, working or waiting ones. Nothing is deleted.
 */
export function ParkOldChats({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const C = CHAT_LIST.copy;
  const [days, setDays] = useState<number>(CHAT_LIST.parkDays[0]);
  const sessions = useIdx((s) => s.sessions);
  const attention = useIdx((s) => s.attention);
  const permissions = useIdx((s) => s.permissions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const projects = useIdx((s) => s.projects);
  const here = useIdx((s) => s.windowProjectIds);
  const parked = usePrefs((p) => p.parked);
  // ticket 737 (Simpler layout): the same dialog puts the chats away (the snooze engine, until they reply); already put-away chats are not offered again.
  const simpler = useSimpler();
  const snoozes = useIdx((s) => s.snoozes);
  const client = useClient();
  const confirm = useRef<HTMLButtonElement>(null);
  // The clock is read when the dialog opens or the days change, not on every render.
  const now = useMemo(() => Date.now(), [open, days]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => {
    if (!open) return [];
    const blocked = new Set(waitingChats({ sessions, attention, permissions, pendingArchive }).map((w) => w.sessionId));
    // The projects open in this window, plus the chats with no project (quick chats live in their own sandbox projects).
    const ids = new Set(Object.values(projects).filter((p) => isListedProject(p) && (here.includes(p.id) || isQuickChat(p))).map((p) => p.id));
    return parkCandidates(Object.values(sessions).filter((x) => !pendingArchive[x.id] && !(simpler && snoozes[x.id])), blocked, parked, ids, days, now, DAY_MS);
  }, [open, sessions, attention, permissions, pendingArchive, projects, here, parked, days, now, simpler, snoozes]);
  const shown = list.slice(0, CHAT_LIST.parkPreview);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={simpler ? PUT_AWAY.copy.bulkTitle : C.parkTitle} description={simpler ? PUT_AWAY.copy.bulkNote : C.parkNote} initialFocusRef={confirm}>
      <div className="flex flex-col gap-3 p-4" data-park-old>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{C.parkDaysLabel}</span>
          <Tabs label={C.parkDaysLabel} value={String(days)} onValueChange={(v) => setDays(Number(v))}
            items={[...CHAT_LIST.parkDays].sort((a, b) => a - b).map((d) => ({ value: String(d), label: C.parkDays(d) }))} />
        </div>
        <p className="text-sm" data-park-count={list.length}>{simpler ? PUT_AWAY.copy.bulkPreview(list.length) : C.parkPreview(list.length)}</p>
        {shown.length > 0 ? (
          <ul className="flex flex-col gap-0.5 text-sm text-muted-foreground">
            {shown.map((x) => <li key={x.id} className="truncate">{sessionLabel(x)} <span className="opacity-70">· {placeOf(projects[x.projectId])}</span></li>)}
            {list.length > shown.length ? <li className="opacity-70">{C.parkMore(list.length - shown.length)}</li> : null}
          </ul>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>{C.cancel}</Button>
          <Button ref={confirm} data-park-confirm disabled={list.length === 0} onClick={() => { const ids = list.map((x) => x.id); if (simpler) void putAwayMany(client, ids, PUT_AWAY.copy.putAwayMany(ids.length)); else parkManyWithUndo(ids); onOpenChange(false); }}>{simpler ? PUT_AWAY.copy.bulkConfirm(list.length) : C.parkConfirm(list.length)}</Button>
        </div>
      </div>
    </Dialog>
  );
}
