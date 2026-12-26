import { FOUND_CLI_NAMES, FOUND_FOLDERS, type FoundCli } from '@idx/protocol/config-found-folders';
import { PROJECT_CARDS } from '@idx/protocol/config-project-cards';
import { ChevronDown, ChevronRight, FolderOpen, FolderPlus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FoundFolder, FoundListResult } from '../host/rpc';
import { preload } from '../host/preload';
import { cn } from '../lib/cn';
import { formatAge, uiPlatform, plainWhen } from '../lib/format';
import { showHereLabel } from '@idx/protocol/config';
import { useNow } from '../lib/useNow';
import { useClient } from '../store/context';
import { Button, DropdownMenu, IconButton, Tooltip, toast, Truncate, EmptyState } from '../ui';
import { CliMark } from '../ui/CliMark';
import { FoundFoldersDetail } from '../settings/labExtras';
import { aboutLine, metaLine, unsavedWhy } from './cards';
import { shortPath } from '../browse/Browser';
import { useCatchUp } from '../store/resync';
import { MoreIcon, RetryIcon } from '../ui/icons';

const C = FOUND_FOLDERS.copy;

/** One set of column classes shared by the header and every row, so they line up. */
const COL = {
  folder: 'flex min-w-0 flex-[2] flex-col justify-center',
  about: 'hidden min-w-0 flex-[4] flex-col justify-center @xl:flex',
  clis: 'hidden w-28 shrink-0 items-center gap-1 @2xl:flex',
  activity: 'hidden w-28 shrink-0 text-right tabular-nums @xl:block',
  actions: 'flex w-56 shrink-0 items-center justify-end gap-1',
} as const;
/** In the Add project dialog the list is narrow: the folder takes the width, "What it is" and the CLIs give way. */
const COL_COMPACT = { ...COL, folder: 'flex min-w-0 flex-[3] flex-col justify-center', about: 'hidden', clis: 'hidden w-12 shrink-0 items-center gap-1 @md:flex' } as const;

/** The line under the folder name: worktrees and "same repo" flags, plain words. */
export function flagsLine(f: FoundFolder): string {
  const parts: string[] = [];
  if (f.worktrees.length > 0) parts.push(C.worktrees(f.worktrees.length));
  for (const d of f.duplicates.slice(0, 1)) parts.push(C.sameRepo(d.projectName ? C.sameRepoProject(d.projectName) : shortPath(d.path)));
  if (f.duplicates.length > 1) parts.push(`+${f.duplicates.length - 1}`);
  return parts.join(' · ');
}

function Row({ COL, f, now, open, toggle, onAdd, onIgnore, onIgnoreParent }: { COL: Record<'folder' | 'about' | 'clis' | 'activity' | 'actions', string>; f: FoundFolder; now: number; open: boolean; toggle(): void; onAdd(): void; onIgnore(): void; onIgnoreParent(): void }) {
  const name = f.path.split('/').filter(Boolean).pop() ?? f.path;
  const flags = flagsLine(f);
  const meta = metaLine(f.card);
  const unsaved = f.card.unsaved ? `${PROJECT_CARDS.copy.unsaved}: ${unsavedWhy(f.card).join('; ')}` : '';
  const aboutHover = [aboutLine(f.card), meta, unsaved, f.path].filter(Boolean).join('\n');
  const [menu, setMenu] = useState(false);
  return (
    <div role="row" data-testid="found-folder-row" data-found-row={f.path} data-found-state={f.state} className="group flex h-11 items-center gap-3 rounded-md px-3 text-sm transition-quick state-fill">
      <span className={COL.folder}>
        <span className="flex min-w-0 items-center gap-1">
          {f.worktrees.length > 0 ? (
            <button type="button" data-found-toggle={f.path} aria-expanded={open} aria-label={`${C.worktrees(f.worktrees.length)}: ${name}`} onClick={toggle}
              className="flex size-icon shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-ring">
              {open ? <ChevronDown className="size-icon-status" /> : <ChevronRight className="size-icon-status" />}
            </button>
          ) : null}
          <Truncate text={name} className="font-medium text-foreground" />
        </span>
        <Truncate text={flags || shortPath(f.path)} data-found-flags={flags ? '' : undefined} className={cn('block text-xs', flags ? 'text-foreground' : 'text-muted-foreground')} />
      </span>
      <Tooltip bare label={aboutHover}>
      <span className={COL.about} data-found-about aria-description={aboutHover}>
        <Truncate text={f.card.computedAt === null ? PROJECT_CARDS.copy.reading : f.card.description ?? ''} className={cn('block text-sm', f.card.description ? 'text-foreground' : 'text-muted-foreground')} />
        {meta ? <Truncate text={meta} className="block text-xs text-muted-foreground" /> : null}
      </span>
      </Tooltip>
      <span className={COL.clis} data-found-clis={f.clis.map((c) => c.cli).join(',')}>
        {f.clis.length === 0 ? <span className="text-xs text-muted-foreground">-</span> : f.clis.slice(0, 5).map((c) => (
          <Tooltip key={c.cli} bare label={`${FOUND_CLI_NAMES[c.cli as FoundCli]}${c.lastAt ? `: ${formatAge(now - c.lastAt)} ago` : ''}`}><span className="inline-flex" aria-description={`${FOUND_CLI_NAMES[c.cli as FoundCli]}${c.lastAt ? `: ${formatAge(now - c.lastAt)} ago` : ''}`}><CliMark agent={c.cli} always size="sm" surface="panel" className="pointer-events-none" /></span></Tooltip>
        ))}
      </span>
      <Tooltip bare label={f.lastActivityAt === null ? '' : plainWhen(f.lastActivityAt)}>
      <span className={cn(COL.activity, 'text-xs text-muted-foreground')} aria-description={f.lastActivityAt === null ? undefined : plainWhen(f.lastActivityAt)}>
        {f.lastActivityAt === null ? PROJECT_CARDS.copy.never : `${PROJECT_CARDS.copy.states[f.state]} · ${formatAge(now - f.lastActivityAt)}`}
      </span>
      </Tooltip>
      <div className={COL.actions}>
        <Button size="xs" variant="secondary" data-found-add={f.path} aria-label={`${C.addAsProject}: ${name}`} onClick={onAdd}><FolderPlus aria-hidden />{C.add}</Button>
        <Button size="xs" variant="ghost" data-found-ignore={f.path} aria-label={`${C.ignore}: ${name}`} onClick={onIgnore}>{C.ignore}</Button>
        <Tooltip label={C.reveal}>
          <IconButton label={`${C.reveal}: ${name}`} size="xs" variant="quiet" data-found-reveal={f.path} onClick={() => void preload().revealInFinder(f.path)}><FolderOpen /></IconButton>
        </Tooltip>
        <DropdownMenu label="Found folder actions" align="end" open={menu} onOpenChange={setMenu}
          entries={menu ? [{ kind: 'item', id: 'ignore-parent', label: C.ignoreParent, onSelect: onIgnoreParent }] : []}
          trigger={(p) => <IconButton {...p} label={`Found folder actions: ${name}`} size="xs" variant="quiet" data-found-menu={f.path}><MoreIcon /></IconButton>} />
      </div>
    </div>
  );
}

function Worktrees({ f, now }: { f: FoundFolder; now: number }) {
  return (
    <ul data-found-worktrees={f.path} className="mb-1 ml-10 flex flex-col gap-px pl-3">
      {f.worktrees.map((w) => (
        <li key={w.path} data-found-worktree={w.path} className="flex h-8 items-center gap-3 text-xs text-muted-foreground">
          <span className="w-40 shrink-0 truncate text-muted-foreground">{C.worktreeOf} {f.path.split("/").pop()}</span>
          <Truncate text={w.branch ?? shortPath(w.path)} className="w-40 shrink-0 text-foreground" />
          <Truncate text={w.path} className="min-w-0 flex-1" />
          <span className="shrink-0 tabular-nums text-muted-foreground">{w.lastAt === null ? '' : formatAge(now - w.lastAt)}</span>
          <IconButton label={`${C.reveal}: ${w.path}`} size="xs" variant="quiet" onClick={() => void preload().revealInFinder(w.path)}><FolderOpen /></IconButton>
        </li>
      ))}
    </ul>
  );
}

/**
 * ticket 725 Found folders (Labs): folders you worked in that are not projects yet. Asks the host for the cached list (which starts a pass only when the
 * last one is old), asks again shortly while a pass runs, and never asks more often than `renderer.pollMs`. Nothing here writes: Add as project is the
 * same `project.create` the Add folder button uses, Ignore is the app's own list, Show in Finder opens Finder.
 */
export function FoundFoldersPanel({ onCount, compact = false }: { onCount?: (n: number) => void; compact?: boolean }) {
  const COL_ = compact ? COL_COMPACT : COL;
  const client = useClient();
  const now = useNow(FOUND_FOLDERS.renderer.clockMs);
  const [res, setRes] = useState<FoundListResult | null>(null);
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(new Set());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  const onCountRef = useRef(onCount);
  onCountRef.current = onCount;

  const apply = useCallback((r: FoundListResult) => {
    if (!alive.current) return;
    setRes(r);
    onCountRef.current?.(r.folders.length);
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (r.scan.running || r.scan.reading > 0) timer.current = setTimeout(() => { void ask(false); }, FOUND_FOLDERS.renderer.pollMs);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const ask = useCallback(async (kick: boolean) => {
    try { apply(await client.call('found.list', kick ? { kick: true } : {})); } catch { /* the host cannot answer: the old list stays */ }
  }, [client, apply]);
  useEffect(() => {
    alive.current = true;
    void ask(true);
    return () => { alive.current = false; if (timer.current) clearTimeout(timer.current); };
  }, [ask]);
  useCatchUp('found-folders', () => ask(false));

  const run = async (fn: () => Promise<FoundListResult>) => { try { apply(await fn()); } catch { toast({ title: C.addFailed, tone: 'error' }); } };
  const add = async (f: FoundFolder) => {
    try {
      await client.call('project.create', { path: f.path });
      toast({ title: C.added, tone: 'success' });
      await ask(false);
    } catch { toast({ title: C.addFailed, tone: 'error' }); }
  };

  if (res === null) return <p role="status" className="px-4 py-6 text-sm text-muted-foreground">{PROJECT_CARDS.copy.reading}</p>;
  if (!res.enabled) return <p role="status" data-found-off className="px-4 py-6 text-sm text-muted-foreground">{C.off}</p>;
  const s = res.scan;
  const status = s.running ? C.scanning(s.dirsListed) : s.reading > 0 ? C.reading(s.reading) : s.finishedAt === null ? C.neverScanned : C.lastScan(formatAge(now - s.finishedAt));
  // ticket 1183 r3: while nothing has been found, one muted line. The list (and its heading) appears with the first folder.
  if (res.folders.length === 0 && (s.running || s.reading > 0 || s.finishedAt === null)) {
    return <p role="status" data-found-status className="px-4 py-6 text-sm text-muted-foreground">{status}</p>;
  }
  return (
    <div className="@container flex min-h-0 flex-1 flex-col" data-found-panel data-found-scanning={s.running || s.reading > 0 ? '' : undefined}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">{C.intro}</p>
        <span role="status" data-found-status className="text-xs tabular-nums text-muted-foreground">{status}</span>
        {res.ignored > 0 ? (
          <span className="flex items-center gap-1 text-xs text-muted-foreground" data-found-ignored={res.ignored}>
            {C.ignored(res.ignored)}
            <Button size="xs" variant="ghost" data-found-restore onClick={() => void run(() => client.call('found.restore', {}))}>{C.restoreIgnored}</Button>
          </span>
        ) : null}
        {/* One state at a time: while it looks, the status says so (and the spinner); the button is there when it is not. */}
        {s.running ? null : <Button size="xs" variant="secondary" data-found-scan onClick={() => void run(() => client.call('found.scan', {}))}><RetryIcon aria-hidden />{C.scanNow}</Button>}
      </div>
      <FoundFoldersDetail />
      {s.partial ? <p role="status" data-found-partial className="px-4 pt-2 text-xs text-muted-foreground">{C.partial}</p> : null}
      {res.cap !== null ? <p className="px-4 pt-2 text-xs text-muted-foreground">{C.limited(res.cap)}</p> : null}
      {res.folders.length === 0 ? (
        s.running || s.finishedAt === null ? null : <div data-found-empty className="px-4"><EmptyState compact icon={FolderOpen} title={C.empty} /></div>
      ) : (
        <div role="table" aria-label={C.tab} className="flex min-h-0 flex-1 flex-col">
          <div role="row" className="flex items-center gap-3 border-b border-border px-4 pb-1.5 pt-1 text-xs font-medium text-muted-foreground">
            <span role="columnheader" className={COL_.folder}>{C.column}</span>
            <span role="columnheader" className={COL_.about}>{PROJECT_CARDS.copy.column}</span>
            <span role="columnheader" className={cn(COL_.clis, 'whitespace-nowrap')}>{C.cliColumn}</span>
            <span role="columnheader" className={COL_.activity}>{C.activityColumn}</span>
            <span role="columnheader" aria-hidden className={COL_.actions} />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-1" data-found-list>
            {res.folders.map((f) => (
              <div key={f.path}>
                <Row COL={COL_} f={f} now={now} open={openRows.has(f.path)}
                  toggle={() => setOpenRows((o) => { const n = new Set(o); if (n.has(f.path)) n.delete(f.path); else n.add(f.path); return n; })}
                  onAdd={() => void add(f)} onIgnore={() => void run(() => client.call('found.ignore', { path: f.path }))}
                  onIgnoreParent={() => void run(() => client.call('found.ignore', { path: f.path, scope: 'parent' }))} />
                {openRows.has(f.path) && f.worktrees.length > 0 ? <Worktrees f={f} now={now} /> : null}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
