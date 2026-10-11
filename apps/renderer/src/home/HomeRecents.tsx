import { keysFor, RENDERER } from '#config';
import { Folder, FolderPlus, History, MessageSquare, MessageSquarePlus } from 'lucide-react';
import { forwardRef, type KeyboardEvent, type ReactNode, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import type { Project, Session } from '../host/rpc';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useReadingWidth } from '../lib/readingWidth';
import { useNow } from '../lib/useNow';
import { glyphFor } from '../sidebar/status';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { homeProjects, homeRecents } from '../store/selectors';
import { Button, SkeletonList, StatusGlyph, Tooltip, Truncate } from '../ui';

/** Lets the composer hand the keyboard to the list: ↓ lands on the first row, ↑ on the last. */
export interface HomeRecentsHandle { focusEdge(dir: 'first' | 'last'): boolean }

const ITEM = '[data-home-item]';

function Row({ icon, title, meta, time, onOpen }: { icon: ReactNode; title: string; meta: string; time?: string; onOpen: () => void }) {
  return (
    <li>
      <button type="button" data-home-item onClick={onOpen}
        className="flex h-row-slim w-full min-w-0 items-center gap-2.5 rounded-md px-2.5 text-left transition-quick hover:bg-hover focus-visible:bg-hover">
        {icon}
        <Truncate text={title} className="min-w-0 flex-1 text-sm text-foreground" />
        <Truncate text={meta} className="max-w-sidebar shrink text-xs text-muted-foreground" />
        {time ? <span className="w-8 shrink-0 text-right text-xs tabular-nums text-subtle-foreground">{time}</span> : null}
      </button>
    </li>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="flex flex-col gap-0.5">
      <h2 className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">{label}</h2>
      <ul className="flex flex-col gap-0.5">{children}</ul>
    </section>
  );
}

/**
 * Below Home's composer: quick actions, then recent chats (every project and sandbox, newest first) and
 * folders. ↑/↓ move between rows, ↵ opens one, Esc (or ↑ on the first row) goes back to the composer.
 */
export const HomeRecents = forwardRef<HomeRecentsHandle>(function HomeRecents(_props, ref) {
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const width = useReadingWidth();
  const now = useNow(RENDERER.clockTickMs * 30);
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const hidden = useIdx((s) => s.pendingArchive);
  const load = useIdx((s) => s.recentLoad);
  const recents = useMemo(() => homeRecents({ sessions, projects, pendingArchive: hidden }, RENDERER.home.recentLimit), [sessions, projects, hidden]);
  const folders = useMemo(() => homeProjects(projects, RENDERER.home.projectLimit), [projects]);
  const list = useRef<HTMLDivElement>(null);

  // Fresh every time Home shows: sessions of projects that are not open in this window are not in the store yet.
  useEffect(() => { void loadAllSessions(client, store); }, [client, store]);

  const items = () => Array.from(list.current?.querySelectorAll<HTMLElement>(ITEM) ?? []);
  useImperativeHandle(ref, () => ({
    focusEdge(dir) {
      const all = items();
      const el = dir === 'first' ? all[0] : all.at(-1);
      el?.focus();
      return el !== undefined;
    },
  }), []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    if (e.key === 'Escape') { e.preventDefault(); actions.focusComposer(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); all[Math.min(at + 1, all.length - 1)]?.focus(); return; }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (at === 0) actions.focusComposer();
      else all[at - 1]?.focus();
    }
  };

  const openSession = (x: Session) => { void actions.openProject(x.projectId).then(() => actions.selectSession(x.projectId, x.id)); };
  const placeOf = (x: Session): string => {
    const p = projects[x.projectId];
    // A sandbox's folder name is generated, so it is never shown (same rule as the new-chat hero).
    return p?.kind === 'sandbox' ? 'Sandbox' : p?.name ?? '';
  };
  const firstLoad = load.status !== 'ready' && load.status !== 'error' && recents.length === 0;

  return (
    <div className={cn('mx-auto flex w-full flex-col gap-5 px-gutter pt-1 pb-6', width)}>
      <div role="group" aria-label="Quick actions" className="flex flex-wrap items-center justify-center gap-2">
        <Tooltip label="New chat" keys={keysFor('chat.new')}>
          <Button size="sm" variant="outline" onClick={() => void actions.newChat()}><MessageSquarePlus aria-hidden />New chat</Button>
        </Tooltip>
        <Tooltip label="Add folder" keys={keysFor('project.open')}>
          <Button size="sm" variant="outline" onClick={() => void actions.addFolder()}><FolderPlus aria-hidden />Add folder</Button>
        </Tooltip>
        <Tooltip label="Open recent" keys={keysFor('palette')}>
          <Button size="sm" variant="outline" onClick={() => actions.setPaletteOpen(true, 'recent')}><History aria-hidden />Open recent…</Button>
        </Tooltip>
      </div>
      <div ref={list} onKeyDown={onKeyDown} className="flex flex-col gap-5">
        {firstLoad ? <SkeletonList rows={3} rowClassName="h-row-slim" label="Loading recent chats" /> : null}
        {recents.length > 0 ? (
          <Section label="Recent">
            {recents.map((x) => {
              const g = glyphFor(x.status);
              return (
                <Row key={x.id} icon={<span className="flex size-icon shrink-0 items-center justify-center"><StatusGlyph kind={g.kind} label={g.label} /></span>}
                  title={x.title} meta={placeOf(x)} time={formatAge(now - x.lastEventAt)} onOpen={() => openSession(x)} />
              );
            })}
          </Section>
        ) : null}
        {folders.length > 0 ? (
          <Section label="Projects">
            {folders.map((p: Project) => (
              <Row key={p.id} icon={<Folder aria-hidden className="size-icon shrink-0 text-muted-foreground" />}
                title={p.name} meta={p.path} onOpen={() => void actions.openProject(p.id)} />
            ))}
          </Section>
        ) : null}
        {!firstLoad && recents.length === 0 && folders.length === 0 ? (
          <p role="status" className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <MessageSquare aria-hidden className="size-icon-sm" />Your chats and folders will show up here.
          </p>
        ) : null}
      </div>
    </div>
  );
});
