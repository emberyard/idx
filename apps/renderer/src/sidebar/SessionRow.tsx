import { CHAT_STOP, keysFor, LAYOUT, LISTS, STATUS_HINTS, type ShortcutId } from '#config';
import { useLimitTip } from '../accounts/limit';
import { useStopChat } from '../chat/stopChat';
import { resumeCommand } from '../lib/resumeCommand';
import { preload } from '../host/preload';
import { poppedSession, sessionLabel } from '../store/selectors';
import { dragOutProps, OPEN_NEW_COLUMN, RowActions } from './RowActions';
import { moveEntries } from './moveEntries';
import { DROP_LINE, moveInList, type RowReorder, useReorderTarget } from './reorder';
import type { Session } from '../host/rpc';
import { Archive, ArrowDownToLine, Columns2, Copy, GitFork, Pencil, PictureInPicture2, Pin, PinOff, PowerOff, SquareTerminal } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { MoveTo } from './manualOrder';
import { cn } from '../lib/cn';
import { isContextMenuKey } from '../lib/dom';
import { formatAge } from '../lib/format';
import { type MenuEntry, StatusGlyph, toast, Truncate } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { glyphFor } from './status';
import { usePreferredModel } from '../composer/modelPrefs';
import { previewLine, rowDetail } from './rowDetail';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useActions, useIdx } from '../store/context';
import { agentOf, modeKey } from '../store/modes';
import { usePrefs } from '../theme/prefs';
import { useOpenInTerminalConfirm } from '../chat/OpenInTerminalConfirm';

const copy = (text: string, what: string) => {
  void navigator.clipboard?.writeText(text).then(
    () => toast({ title: `Copied ${what}` }),
    () => toast({ title: `Couldn't copy ${what}`, tone: 'error' }),
  );
};

/** The row's quick actions: the same menu from the hover ⋯ and from a right-click. */
function sessionMenu(session: Session, actions: ReturnType<typeof useActions>, rename: () => void, poppedViewId: string | null, openInTerminal: () => void, inFront: boolean, openColumn: (() => void) | null, stop: { live: boolean; run: () => void }, order: MenuEntry[]): MenuEntry[] {
  /** The chat keys act on the chat in front, so only its row shows them. */
  const k = (id: ShortcutId): { keys?: string } => (inFront ? { keys: keysFor(id) } : {});
  const claude = session.kind === 'claude';
  const resume = resumeCommand(session);
  // Gemini parity: a Gemini session hands off to `gemini --resume` once it has a provider id; Fork stays Claude-only.
  const terminal = claude || (session.kind === 'gemini' && session.providerSessionId !== undefined);
  return [
    // ticket 217: on a wide window, beside the chat in focus (the window's keys follow the new column).
    ...(openColumn ? [{ kind: 'item', id: 'open-column', label: OPEN_NEW_COLUMN, icon: Columns2, onSelect: openColumn } satisfies MenuEntry, { kind: 'separator', id: 'sep-column' } satisfies MenuEntry] : []),
    { kind: 'item', id: 'rename', label: 'Rename…', icon: Pencil, ...k('session.rename'), onSelect: rename },
    { kind: 'item', id: 'pin', label: session.pinned ? 'Unpin' : 'Pin', icon: session.pinned ? PinOff : Pin,
      onSelect: () => void actions.setPinned(session.id, !session.pinned) },
    ...(order.length > 0 ? [{ kind: 'separator', id: 'sep-move' } satisfies MenuEntry, ...order] : []),
    // Fork needs provider history (the host refuses otherwise), same rule as the session header.
    ...(claude && session.providerSessionId ? [{ kind: 'item', id: 'fork', label: 'Fork', icon: GitFork, ...k('session.fork'), onSelect: () => void actions.forkSession(session.id) } satisfies MenuEntry] : []),
    { kind: 'separator', id: 'sep-copy' },
    { kind: 'item', id: 'copy-id', label: 'Copy chat ID', icon: Copy, onSelect: () => copy(session.id, 'Chat ID') },
    ...(resume
      ? [{ kind: 'item', id: 'copy-resume', label: 'Copy resume command', icon: Copy, onSelect: () => copy(resume, 'resume command') } satisfies MenuEntry]
      : []),
    ...(terminal ? [{ kind: 'item', id: 'terminal', label: 'Open in terminal', icon: SquareTerminal, onSelect: openInTerminal } satisfies MenuEntry] : []),
    // ticket 7: one window per chat. Popped out: go to it or dock it back; else pop it out.
    ...(poppedViewId
      ? [{ kind: 'item', id: 'go-to-window', label: 'Go to its window', icon: PictureInPicture2, onSelect: () => void preload().views.focus(poppedViewId) } satisfies MenuEntry,
        { kind: 'item', id: 'dock-back', label: 'Dock back', icon: ArrowDownToLine, ...k('view.dockBack'), onSelect: () => void actions.dockBack(poppedViewId) } satisfies MenuEntry]
      : [{ kind: 'item', id: 'pop-out', label: 'Open in new window', icon: PictureInPicture2, ...k('view.popOut'),
          onSelect: () => void actions.popOut({ kind: 'session', projectId: session.projectId, ref: { sessionId: session.id } }) } satisfies MenuEntry]),
    // ticket 232: frees the chat's memory, keeps it in the list (a busy chat asks first).
    { kind: 'item', id: 'stop-chat', label: CHAT_STOP.copy.menu, icon: PowerOff, disabled: !stop.live, description: stop.live ? CHAT_STOP.copy.menuHint : CHAT_STOP.copy.menuAlready, onSelect: stop.run },
    { kind: 'separator', id: 'sep-archive' },
    { kind: 'item', id: 'archive', label: 'Archive', icon: Archive, ...k('session.archive'), onSelect: () => actions.archiveSession(session.id) },
  ];
}

/** Title + relative time + status dot; a second line only when something is not the default. */
/** `reorder` (ticket 298): the group this row sits in and the group as shown; without it the row is not movable (Home, search results). */
export function SessionRow({ session, active, slim = false, now, onSelect, reorder }: { session: Session; active: boolean; slim?: boolean; now: number; onSelect: () => void; reorder?: RowReorder }) {
  const g = glyphFor(session.status);
  const models = useIdx((s) => s.models);
  const profileModel = useIdx((s) => s.profiles.find((p) => p.id === session.profileId)?.model ?? null);
  const projectModel = usePreferredModel(session.projectId);
  const defaultMode = usePrefs((p) => p.modeByProject[modeKey(session.projectId, agentOf(session.kind))] ?? p.defaultMode);
  const actions = useActions();
  const poppedViewId = useIdx((s) => poppedSession(s, session.projectId, session.id)?.id ?? null);
  // ticket 217: the chat is of the project in front and the window has room for columns.
  const canColumn = useIdx((s) => s.columnFit >= 2 && s.activeProjectId === session.projectId && s.view === 'chat');
  const openColumn = canColumn ? () => actions.openInColumn(session.id) : null;
  const dots = useRef<HTMLButtonElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const move = (id: string, to: MoveTo) => { if (reorder) moveInList(actions, reorder.list, reorder.visible, id, to); };
  const target = useReorderTarget(reorder, session.id, move);
  const handoff = useOpenInTerminalConfirm();
  const stopChat = useStopChat();
  // ticket 232: a started chat whose CLI is not running reads as stopped (a quiet outline, not a filled dot).
  const live = useIdx((s) => s.live[session.id] === true);
  // ticket 314: a chat whose account has reached a plan limit says so, quietly, on its dot's tooltip.
  const limitTip = useLimitTip(session.profileId, session.model);
  const stopped = !live && session.providerSessionId !== undefined && session.kind !== 'shell' && !session.handoff && (g.kind === 'idle' || g.kind === 'done');
  // ticket 217: a wide window (the sidebar is wider too) gives each chat a second line: what it is doing, or how it ended.
  const wide = useMediaQuery(`(min-width: ${LAYOUT.wide.minWidth}px)`);
  const preview = useIdx((s) => (wide && !slim ? previewLine(session, s.messages[session.id], s.permissions[session.id], LISTS.previewChars) : ''));
  const detail = useMemo(
    () => (slim ? [] : rowDetail(session, { models, projectModel, profileModel, defaultMode })),
    [slim, session, models, projectModel, profileModel, defaultMode],
  );
  if (renaming) {
    return (
      <div className="flex min-h-row-slim items-center px-1">
        <InlineEdit
          value={sessionLabel(session)}
          label="Rename chat"
          className="w-full"
          onDone={(title) => {
            setRenaming(false);
            if (title) void actions.renameSession(session.id, title);
            requestAnimationFrame(() => dots.current?.focus());
          }}
        />
      </div>
    );
  }
  const popOut = () => (poppedViewId ? void preload().views.focus(poppedViewId) : void actions.popOut({ kind: 'session', projectId: session.projectId, ref: { sessionId: session.id } }));
  const title = sessionLabel(session);
  return (
    <div className={cn('group relative', DROP_LINE)} data-menu-open={menuOpen || undefined} data-chat-row={session.id} {...target}>
      <button
        type="button"
        aria-current={active || undefined}
        onClick={onSelect}
        // ticket 180: double-click the title to rename it (Enter saves, Esc cancels).
        onDoubleClick={() => setRenaming(true)}
        // ticket 66: drag the chat out of the window to open it in its own window.
        {...dragOutProps(title, popOut, canColumn ? session.id : undefined, reorder ? { list: reorder.list, id: session.id } : undefined)}
        onContextMenu={(e) => { e.preventDefault(); setMenuOpen(true); }}
        onKeyDown={(e) => { if (isContextMenuKey(e)) { e.preventDefault(); setMenuOpen(true); } }}
        className={cn(
          'flex min-h-row-slim w-full flex-col justify-center gap-0.5 rounded-md px-2.5 py-1.5 text-left transition-quick',
          active ? 'bg-sidebar-row-active' : 'hover:bg-sidebar-row-hover',
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <StatusGlyph kind={g.kind} label={stopped ? `${g.label}, ${CHAT_STOP.copy.stoppedLabel}` : g.label} hollow={stopped} {...(stopped || limitTip ? { title: [stopped ? CHAT_STOP.copy.stoppedTitle : STATUS_HINTS[g.kind], limitTip].filter(Boolean).join(' · ') } : {})} />
          <Truncate text={title} full={session.titleFull} className={cn('text-sm font-medium', slim ? 'text-sidebar-muted-foreground' : 'text-sidebar-foreground')} />
          {poppedViewId ? <PictureInPicture2 aria-label="Open in its own window" className="size-icon-status shrink-0 text-sidebar-muted-foreground" /> : null}
          {/* ticket 82: the chat is continuing in a terminal (ticket 77 handoff); the composer says so too. */}
          {session.handoff ? <SquareTerminal aria-label="Continuing in terminal" data-handoff className="size-icon-status shrink-0 text-sidebar-muted-foreground" /> : null}
          {/* The ⋯ fades in over the time on hover (opacity only, design language §8). */}
          <span className="ml-auto flex min-w-13 shrink-0 items-center justify-end gap-1 text-xs tabular-nums text-sidebar-muted-foreground transition-quick group-hover:opacity-0 group-focus-within:opacity-0 group-data-[menu-open]:opacity-0">
            {session.pinned ? <Pin aria-label="Pinned" role="img" className="size-icon-status"><title>Pinned</title></Pin> : null}
            {formatAge(now - session.lastEventAt)}
          </span>
        </span>
        {preview ? (
          <span data-preview className="flex min-w-0 items-center gap-1.5 pl-3.5">
            <Truncate text={preview} className={cn('min-w-0 flex-1 text-xs', session.status === 'needs_you' ? 'text-warning-foreground' : 'text-sidebar-muted-foreground')} />
          </span>
        ) : null}
        {detail.length > 0 ? (
          <span data-detail className="flex min-w-0 pl-3.5">
            <Truncate text={detail.map((d) => d.text).join(' · ')} className="text-xs text-sidebar-muted-foreground">
              {detail.map((d, i) => (
                <span key={d.text}>{i > 0 ? ' · ' : null}<span title={d.hint} className={cn(d.danger && 'text-error-foreground')}>{d.text}</span></span>
              ))}
            </Truncate>
          </span>
        ) : null}
      </button>
      <RowActions label="Chat actions" menuOpen={menuOpen} onMenuOpenChange={setMenuOpen} dotsRef={dots} className="top-1.5"
        onOpenWindow={popOut}
        entries={() => sessionMenu(session, actions, () => setRenaming(true), poppedViewId, () => handoff.confirm(() => void actions.openTerminal(session.id)), active, openColumn, { live, run: () => void stopChat(session.id) }, reorder ? moveEntries(reorder.visible, session.id, (to) => move(session.id, to)) : [])} />
      {handoff.dialog}
    </div>
  );
}
