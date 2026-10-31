import { AUTO_PARK, CHAT_LIST, type LabState } from '#config';
import type { LabRow } from '@idx/protocol/schemas';
import { useMemo, useRef, type ComponentType } from 'react';
import { autoParkCandidates, useAutoParkInput, useMergedChats } from '../sidebar/autoPark';
import { useIdx } from '../store/context';
import { placeOf, sessionLabel } from '../store/selectors';
import { usePrefs } from '../theme/prefs';
import { Button, Dialog } from '../ui';

/*
 * ticket 705: what a Labs row adds beyond its switch, by feature id. `Detail` sits under the row; `confirmFirst` says whether moving the
 * switch to `next` must be confirmed first, and `Confirm` is that dialog (it calls `onDone(true)` to go ahead).
 */
export interface LabExtra {
  Detail?: ComponentType<{ row: LabRow }>;
  confirmFirst?: (row: LabRow, next: LabState) => boolean;
  Confirm?: ComponentType<{ row: LabRow; next: LabState; onDone: (ok: boolean) => void }>;
}

/** The chats auto-park would take now if the switch were `state` (Off previews as On). */
function useAutoParkPreview(row: LabRow, state: LabState) {
  const merged = useMergedChats(true);
  const scope = state === 'off' ? 'on' : state;
  const allows = (projectId: string) => scope === 'on' || row.projects.includes(projectId);
  const read = useAutoParkInput(merged, allows);
  const sessions = useIdx((s) => s.sessions);
  const parked = usePrefs((p) => p.parked);
  return useMemo(() => (merged === null ? null : autoParkCandidates(read())), [merged, sessions, parked, scope, row.projects]); // eslint-disable-line react-hooks/exhaustive-deps
}

function AutoParkDetail({ row }: { row: LabRow }) {
  const picks = useAutoParkPreview(row, row.state);
  if (picks === null) return null;
  return <p data-auto-park-preview={picks.length} className="text-xs text-muted-foreground">{AUTO_PARK.copy.previewLine(picks.length)}</p>;
}

function AutoParkConfirm({ row, next, onDone }: { row: LabRow; next: LabState; onDone: (ok: boolean) => void }) {
  const C = AUTO_PARK.copy;
  const loaded = useAutoParkPreview(row, next);
  const picks = loaded ?? [];
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const go = useRef<HTMLButtonElement>(null);
  const shown = picks.slice(0, CHAT_LIST.parkPreview);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onDone(false); }} title={C.previewTitle} description={C.previewNote} initialFocusRef={go}>
      <div className="flex flex-col gap-3 p-4" data-auto-park-confirm={loaded === null ? undefined : picks.length}>
        {loaded === null ? null : <p className="text-sm">{C.preview(picks.length)}</p>}
        {shown.length > 0 ? (
          <ul className="flex flex-col gap-0.5 text-sm text-muted-foreground">
            {shown.map((p) => {
              const x = sessions[p.id];
              const label = x ? sessionLabel(x) : p.id;
              return <li key={p.id} className="truncate" title={label}>{label} <span className="opacity-70">· {placeOf(projects[x?.projectId ?? ''])} · {p.reason === 'merged' ? C.reasonMerged : C.reasonIdle}</span></li>;
            })}
            {picks.length > shown.length ? <li className="opacity-70">{C.more(picks.length - shown.length)}</li> : null}
          </ul>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onDone(false)}>{C.cancel}</Button>
          <Button ref={go} data-auto-park-go disabled={loaded === null} onClick={() => { usePrefs.getState().update({ autoParkConfirmed: true }); onDone(true); }}>{C.confirm}</Button>
        </div>
      </div>
    </Dialog>
  );
}

export const LAB_EXTRAS: Readonly<Record<string, LabExtra>> = {
  [AUTO_PARK.labId]: {
    Detail: AutoParkDetail,
    confirmFirst: (row, next) => row.state === 'off' && next !== 'off' && !usePrefs.getState().autoParkConfirmed,
    Confirm: AutoParkConfirm,
  },
};
