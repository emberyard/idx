import { AUTO_PARK, CHAT_LIST, type LabState } from '#config';
import { FRECENCY } from '@idx/protocol/config-frecency';
import { FOUND_FOLDERS } from '@idx/protocol/config-found-folders';
import type { LabRow } from '@idx/protocol/schemas';
import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { autoParkCandidates, useAutoParkInput, useMergedChats } from '../sidebar/autoPark';
import { useClient, useIdx } from '../store/context';
import { refreshFrecency } from '../store/frecency';
import { placeOf, sessionLabel } from '../store/selectors';
import { usePrefs } from '../theme/prefs';
import { Button, Dialog, toast } from '../ui';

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

/** ticket 725: Found folders. Where to look and what to leave alone: roots (one per line), excludes (a name, or a whole path), depth. Saved in the app's own settings; the next scan uses them. */
export function FoundFoldersDetail() {
  const C = FOUND_FOLDERS.copy;
  const client = useClient();
  const [roots, setRoots] = useState('');
  const [excludes, setExcludes] = useState('');
  const [depth, setDepth] = useState<number>(FOUND_FOLDERS.depth.default);
  const [isDefault, setIsDefault] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [editExcludes, setEditExcludes] = useState(false);
  const fill = (c: { roots: string[]; excludes: string[]; depth: number; isDefault: boolean }) => { setRoots(c.roots.join('\n')); setExcludes(c.excludes.join('\n')); setDepth(c.depth); setIsDefault(c.isDefault); setLoaded(true); };
  useEffect(() => { let live = true; void client.call('found.config', {}).then((c) => { if (live) fill(c); }).catch(() => undefined); return () => { live = false; }; }, [client]);
  const lines = (t: string) => t.split('\n').map((l) => l.trim()).filter(Boolean);
  const save = async (reset: boolean) => {
    try {
      fill(await client.call('found.setConfig', reset ? { reset: true } : { roots: lines(roots), excludes: lines(excludes), depth }));
      toast({ title: C.settingsSaved, tone: 'success' });
    } catch { toast({ title: C.settingsInvalid, tone: 'error' }); }
  };
  const area = 'min-h-16 w-full rounded-md border border-border bg-background p-2 font-mono text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  return (
    <div data-found-settings className="flex flex-col gap-2 border-t border-border px-4 py-3 text-xs text-muted-foreground">
      <label className="flex flex-col gap-1">{C.settingsRoots}
        <textarea data-found-roots value={roots} rows={Math.max(2, roots.split("\n").length)} disabled={!loaded} onChange={(e) => setRoots(e.target.value)} className={area} spellCheck={false} />
      </label>
      <div className="flex flex-col gap-1">
        <button type="button" className="w-fit text-left font-medium text-foreground" data-found-excludes-toggle aria-expanded={editExcludes} onClick={() => setEditExcludes((v) => !v)}>
          {C.editExcludes(lines(excludes).length)}
        </button>
        {editExcludes ? (
          <label className="flex flex-col gap-1">{C.settingsExcludes}
            <textarea data-found-excludes value={excludes} rows={Math.max(4, excludes.split('\n').length)} disabled={!loaded} onChange={(e) => setExcludes(e.target.value)} className={area} spellCheck={false} />
          </label>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">{C.settingsDepth}
          <input data-found-depth type="number" min={FOUND_FOLDERS.depth.min} max={FOUND_FOLDERS.depth.max} value={depth} disabled={!loaded} onChange={(e) => setDepth(Number(e.target.value) || FOUND_FOLDERS.depth.default)}
            className="h-control-sm w-16 rounded-md border border-border bg-background px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        </label>
        <span className="flex-1" />
        <Button size="xs" variant="ghost" data-found-reset disabled={!loaded || isDefault} onClick={() => void save(true)}>{C.settingsReset}</Button>
        <Button size="xs" variant="outline" data-found-save disabled={!loaded} onClick={() => void save(false)}>{C.settingsSave}</Button>
      </div>
    </div>
  );
}

/** ticket 539: how much Frecency has remembered, and the one way to clear it (Off never deletes). */
function FrecencyDetail({ row }: { row: LabRow }) {
  const client = useClient();
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all(FRECENCY.kinds.map((k) => client.call('frecency.scores', { kind: k, limit: 1 }))).then((rs) => { if (live) setN(rs.reduce((a, r) => a + r.total, 0)); }, () => undefined);
    return () => { live = false; };
  }, [client, row.state]);
  // The host answers nothing while Off, so a count is shown only when it is on; Forget works in every state.
  const [sure, setSure] = useState(false);
  const forget = () => {
    if (!sure) { setSure(true); return; }
    setSure(false);
    client.call('frecency.forget', {}).then(() => { setN(0); void refreshFrecency(); toast({ title: FRECENCY.copy.forgotten }); }, () => undefined);
  };
  return (
    <div className="flex items-center gap-3" data-frecency-detail={n ?? undefined}>
      {row.state !== 'off' && n !== null ? <p className="text-xs text-muted-foreground">{FRECENCY.copy.detail(n)}</p> : null}
      <Button size="sm" variant="outline" onClick={forget} onBlur={() => setSure(false)}>{sure ? FRECENCY.copy.forgetConfirm : FRECENCY.copy.forget}</Button>
    </div>
  );
}

export const LAB_EXTRAS: Readonly<Record<string, LabExtra>> = {
  [FRECENCY.labId]: { Detail: FrecencyDetail },
  [AUTO_PARK.labId]: {
    Detail: AutoParkDetail,
    confirmFirst: (row, next) => row.state === 'off' && next !== 'off' && !usePrefs.getState().autoParkConfirmed,
    Confirm: AutoParkConfirm,
  },
};
