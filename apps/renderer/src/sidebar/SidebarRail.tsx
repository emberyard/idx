import { keysFor, LAYOUT, SIDEBAR_NAV, shortcutInfo } from '#config';
import { WORK_COLUMN } from '@idx/protocol/config-work-column';
import { attentionBadge } from '@idx/protocol/chat-facts';
import { Bell, Gauge, LayoutList, ListChecks, Settings, SquarePen } from 'lucide-react';
import { useProjectAccent } from '../lib/projectAccent';
import { type ReactNode, useMemo } from 'react';
import { useNeedsYouList } from '../store/attention';
import { useActions, useIdx } from '../store/context';
import { isListedProject, projectLabel, thisProjectId } from '../store/selectors';
import { IconButton, Tooltip } from '../ui';
import { useWorkColumn } from '../work/columnOn';
import { nextReview, useReview } from '../work/review';
import { useReviewRows } from '../work/useReviewRows';

/**
 * ticket 1183 (R2A2, R2-22, UX-58): under `LAYOUT.sidebar.narrowBelow` the sidebar is an ICON RAIL, not a toggle that hides it: the navigation icons, the
 * Needs you count (on the Inbox icon: the one count), a mark per open project and Settings, each with a tooltip. The window's one sidebar button (or ⌘B) opens the full
 * sidebar over the page; a click on any icon acts at once. One column of 36 px targets, no text, so a title is never cut to three letters.
 */
function RailButton({ label, keys, selected = false, onClick, children, testId }: { label: string; keys?: string | undefined; selected?: boolean; onClick: () => void; children: ReactNode; testId?: string }) {
  return (
    <Tooltip label={label} {...(keys ? { keys } : {})} side="bottom">
      <IconButton label={label} size="md" variant={selected ? 'subtle' : 'quiet'} aria-current={selected ? 'true' : undefined} data-selected={selected || undefined} data-testid={testId} onClick={onClick}
        className="relative app-no-drag">
        {children}
      </IconButton>
    </Tooltip>
  );
}

/** ticket 1801: a project in the rail is its first letter (its chosen colour when it has one), so five projects are five different marks; the name is the tooltip. */
export const railInitial = (name: string): string => (name.match(/[\p{L}\p{N}]/u)?.[0] ?? '?').toLocaleUpperCase();
function ProjectMark({ id, name }: { id: string; name: string }) {
  const accent = useProjectAccent(id);
  return (
    <span aria-hidden data-rail-initial data-project-colour={accent?.slot ?? undefined} style={accent ? { color: accent.color } : undefined}
      className="inline-flex size-icon items-center justify-center rounded-sm border border-current type-caption text-sidebar-muted-foreground">{railInitial(name)}</span>
  );
}

/** ticket 1903: the finished results, here too: how many wait for a look, and a click opens the next one. */
function RailReview({ icon }: { icon: string }) {
  const actions = useActions();
  const on = useWorkColumn();
  const rows = useReviewRows();
  const held = useReview((s) => s.held);
  const next = nextReview(rows, held);
  if (!on || !next) return null;
  const n = rows.filter((r) => r.session.id !== held?.sessionId).length;
  return (
    <RailButton label={WORK_COLUMN.copy.toReviewLabel(n)} testId="rail-review" onClick={() => actions.reviewOpen(next.projectId, next.session.id)}>
      <ListChecks aria-hidden className={icon} />
      <span data-nav-count={n} className="absolute right-0 top-0 min-w-4 rounded-full bg-sidebar px-0.5 text-center text-2xs tabular-nums text-sidebar-foreground">{n}</span>
    </RailButton>
  );
}

/** ticket 1581: the rail has no button of its own for the sidebar; the one button is the window chrome's. */
export function SidebarRail() {
  const actions = useActions();
  const waiting = useNeedsYouList();
  const failed = waiting.filter((i) => i.waiting.cause === 'error').length;
  const badge = attentionBadge(waiting.length, failed);
  const n = badge.count;
  const view = useIdx((s) => s.view);
  const inFront = useIdx(thisProjectId);
  const onNewChat = useIdx((s) => s.activeProjectId === null && s.view === 'chat');
  const windowIds = useIdx((s) => s.windowProjectIds);
  const byId = useIdx((s) => s.projects);
  const projects = useMemo(() => windowIds.filter((id) => isListedProject(byId[id])), [windowIds, byId]);
  const icon = 'size-icon shrink-0 text-sidebar-muted-foreground';
  return (
    <nav aria-label="Sidebar (icons)" data-sidebar-rail data-sidebar-edge style={{ width: LAYOUT.sidebar.railWidth }}
      className="surface-grain flex h-full shrink-0 flex-col items-center gap-1 border-r border-sidebar-border bg-sidebar pb-2 text-sidebar-foreground">
      {/* The window buttons sit in this strip (it drags the window); nothing else does. */}
      <div aria-hidden className="app-drag traffic-row w-full shrink-0" />
      <RailButton label="New chat" keys={keysFor('chat.new')} selected={onNewChat} testId="rail-new-chat" onClick={() => void actions.newChat()}><SquarePen aria-hidden className={icon} /></RailButton>
      <RailButton label={n > 0 ? `${shortcutInfo('inbox.go').label}, ${badge.title}` : shortcutInfo('inbox.go').label} keys={keysFor('inbox.go')} selected={view === 'home'} testId="rail-inbox" onClick={() => actions.openHome()}>
        <Bell aria-hidden className={icon} />
        {n > 0 ? <span data-nav-count={n} className="absolute right-0 top-0 min-w-4 rounded-full bg-sidebar px-0.5 text-center text-2xs tabular-nums text-attn-text">{n}</span> : null}
        {failed > 0 ? <span aria-hidden data-failed-dot className="absolute bottom-0 right-0 size-1.5 rounded-full bg-error" /> : null}
      </RailButton>
      <RailReview icon={icon} />
      <RailButton label="Projects" keys={keysFor('projects.go')} selected={view === 'projects'} testId="rail-projects" onClick={() => actions.openProjects()}><LayoutList aria-hidden className={icon} /></RailButton>
      <RailButton label="Activity" keys={keysFor('activity.go')} selected={view === 'activity'} testId="rail-activity" onClick={() => actions.openActivity()}><Gauge aria-hidden className={icon} /></RailButton>
      {projects.length > 0 ? <span aria-hidden className="my-1 h-px w-6 bg-sidebar-border" /> : null}
      <ul aria-label={SIDEBAR_NAV.copy.projects} className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto">
        {projects.map((id) => {
          const p = byId[id]!;
          return (
            <li key={id}>
              <RailButton label={projectLabel(p)} selected={inFront === id && view === 'chat'} testId={`rail-project-${id}`} onClick={() => void actions.openProject(id)}>
                {/* A project is told apart by its first letter (identical folder icons read as one): the name is the tooltip and the button's label. */}
                <ProjectMark id={id} name={projectLabel(p)} />
              </RailButton>
            </li>
          );
        })}
      </ul>
      <RailButton label="Settings" keys={keysFor('settings.open')} selected={view === 'settings'} testId="rail-settings" onClick={() => actions.openSettings()}><Settings aria-hidden className={icon} /></RailButton>
    </nav>
  );
}
