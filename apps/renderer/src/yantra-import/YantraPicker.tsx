/**
 * ticket 114 Pick projects from Yantra (TEMPORARY: delete this folder and its entry points once Rahul is off Yantra; see
 * apps/host/src/yantra-import/index.ts for the full list). Yantra's project list, newest first, with checkboxes: picked
 * folders become normal projects under their Yantra names, linked in place. Entry points: Home (next to Add folder),
 * ⌘K and Settings ▸ Data; each shows only when Yantra data is found (`useYantraFound`).
 */
import { RENDERER, YANTRA_IMPORT } from '#config';
import { FolderInput } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { HostClient, YantraProject } from '../host/rpc';
import { formatAge } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useNow } from '../lib/useNow';
import { useActions, useClient } from '../store/context';
import { AsyncBoundary, Badge, Button, Dialog, EmptyState, Input, SkeletonList, toast, Truncate } from '../ui';

const C = YANTRA_IMPORT.copy;

/** Open state shared by every entry point (one picker per window). */
let open = false;
const subs = new Set<() => void>();
const setOpen = (v: boolean) => { open = v; for (const s of subs) s(); };
export const openYantraPicker = (): void => setOpen(true);
const useOpen = () => useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => open);

/** Whether Yantra data is on this Mac (asked once per window; any failure = not found, so nothing shows). */
let found: Promise<boolean> | null = null;
export function resetYantraFoundForTests(): void { found = null; }
export function useYantraFound(): boolean {
  const client = useClient();
  const [yes, setYes] = useState(false);
  useEffect(() => {
    let live = true;
    found ??= detect(client);
    void found.then((v) => { if (live) setYes(v); });
    return () => { live = false; };
  }, [client]);
  return yes;
}
const detect = (client: HostClient): Promise<boolean> => client.call('yantra.detect', {}).then((r) => r?.found === true, () => false);

/** Home: the button next to "Add folder" (only when Yantra data is found). */
export function YantraHomeButton() {
  const yes = useYantraFound();
  if (!yes) return null;
  return <Button size="xs" variant="outline" onClick={openYantraPicker}><FolderInput aria-hidden />{C.menu}</Button>;
}

/** Mounted once per window (App root). */
export function YantraPickerHost() {
  const isOpen = useOpen();
  return (
    <Dialog open={isOpen} onOpenChange={setOpen} title={C.title} description={C.promise}>
      {isOpen ? <Picker onDone={() => setOpen(false)} /> : null}
    </Dialog>
  );
}

const pickable = (p: YantraProject) => !p.missing && !p.inIdx;

function Picker({ onDone }: { onDone(): void }) {
  const client = useClient();
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const list = useAsync(() => client.call('yantra.projects', {}), [client]);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [openAfter, setOpenAfter] = useState(true);
  const [busy, setBusy] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const all = list.data?.projects ?? [];
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? all.filter((p) => p.name.toLowerCase().includes(q) || p.path.toLowerCase().includes(q)) : all;
  }, [all, query]);
  const shownPickable = rows.filter(pickable);
  const allShownPicked = shownPickable.length > 0 && shownPickable.every((p) => picked.has(p.path));
  const toggle = (path: string) => setPicked((s) => { const n = new Set(s); if (n.has(path)) n.delete(path); else n.add(path); return n; });
  const toggleShown = () => setPicked((s) => {
    const n = new Set(s);
    for (const p of shownPickable) if (allShownPicked) n.delete(p.path); else n.add(p.path);
    return n;
  });
  const add = async () => {
    if (picked.size === 0) return;
    setBusy(true);
    try {
      const r = await client.call('yantra.add', { paths: [...picked] });
      const n = r.added.length;
      const skipped = r.skipped.map((s) => `${s.path}: ${s.reason}`).join('\n');
      toast({ title: n === 1 ? 'Added 1 project' : `Added ${n} projects`, tone: r.skipped.length > 0 ? 'warning' : 'success',
        ...(skipped ? { description: `Skipped ${r.skipped.length}:\n${skipped}` } : {}) });
      onDone();
      if (openAfter) for (const p of r.added) await actions.openChat(p.id);
    } catch (e) {
      toast({ title: "Couldn't add the projects", description: e instanceof Error ? e.message : String(e), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex min-h-0 flex-col gap-3 pt-3">
      <div className="flex items-center gap-2 px-4">
        <Input ref={search} autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={C.search} aria-label={C.search} className="flex-1" />
        <Button size="xs" variant="ghost" disabled={shownPickable.length === 0} onClick={toggleShown}>{allShownPicked ? 'Select none' : 'Select all'}</Button>
      </div>
      <div className="max-h-composer-max min-h-0 overflow-y-auto border-y border-border">
        <AsyncBoundary status={list.status} error={list.error} onRetry={list.retry} isEmpty={rows.length === 0} errorTitle="Yantra's project list didn't load"
          skeleton={<div className="p-4"><SkeletonList rows={4} rowClassName="h-control" label="Loading Yantra projects" /></div>}
          empty={<EmptyState compact icon={FolderInput} title={all.length === 0 ? 'No Yantra projects found.' : 'No match.'} />}>
          <ul aria-label="Yantra projects" className="flex flex-col">
            {rows.map((p) => {
              const can = pickable(p);
              return (
                <li key={p.path} data-yantra-row={p.path} className="border-b border-border last:border-b-0">
                  <label className={can ? 'flex cursor-pointer items-center gap-3 px-4 py-2 hover:bg-hover' : 'flex items-center gap-3 px-4 py-2 opacity-60'}>
                    <input type="checkbox" className="accent-primary" disabled={!can} checked={can && picked.has(p.path)} onChange={() => toggle(p.path)} aria-label={p.name} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="flex min-w-0 items-center gap-2">
                        <Truncate text={p.name} className="text-sm font-medium text-foreground" />
                        {p.sandbox ? <Badge>{C.sandbox}</Badge> : null}
                        {p.missing ? <Badge tone="warning">{C.missing}</Badge> : null}
                        {p.inIdx ? <Badge tone="success">{C.already}</Badge> : null}
                      </span>
                      <Truncate text={p.path} className="font-mono text-2xs text-muted-foreground" />
                    </span>
                    {p.lastOpenedAt ? <span className="shrink-0 text-xs tabular-nums text-subtle-foreground">{formatAge(now - p.lastOpenedAt)}</span> : null}
                  </label>
                </li>
              );
            })}
          </ul>
        </AsyncBoundary>
      </div>
      <div className="flex items-center gap-3 px-4 pb-4">
        <label className="mr-auto flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" className="accent-primary" checked={openAfter} onChange={(e) => setOpenAfter(e.target.checked)} />{C.openAfter}
        </label>
        <Button variant="outline" onClick={onDone}>Cancel</Button>
        <Button disabled={picked.size === 0 || busy} onClick={() => void add()}>{picked.size > 0 ? `Add ${picked.size}` : 'Add'}</Button>
      </div>
    </div>
  );
}
