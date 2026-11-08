import { ACTION_COPY, CHAT_IDENTITY, CHAT_LABELS, CHAT_STOP, type ChatActionId, LAYOUT, LISTS, MOTION_RULES, RESTART_RESUME, SMART_TITLES, resolveAboutChars, STATUS_HINTS } from '#config';
import { useLimitTip } from '../accounts/limit';
import { resumeCommand } from '../lib/resumeCommand';
import { preload } from '../host/preload';
import { activityAt, isUnread, poppedSession, sessionLabel } from '../store/selectors';
import { dragOutProps, OPEN_NEW_COLUMN, RowActions } from './RowActions';
import { moveEntries } from './moveEntries';
import { DROP_LINE, moveInList, type RowReorder, useReorderTarget } from './reorder';
import type { Session } from '../host/rpc';
import { PictureInPicture2, Pin, SquareTerminal, Trash2 } from 'lucide-react';
import { BranchBadge, useBranchBadge } from '../chat/branchBadge';
import { useRemoveCopy } from '../chat/WorktreeDialogs';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { useMemo, useRef, useState } from 'react';
import type { MoveTo } from './manualOrder';
import { cn } from '../lib/cn';
import { isContextMenuKey } from '../lib/dom';
import { type MenuEntry, StatusGlyph, toast, Truncate } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { agentOfSession, CliMark, cliMarkLabel } from '../ui/CliMark';
import { useItemShown } from './layout';
import { rowDot } from './rowDot';
import { usePreferredModel } from '../composer/modelPrefs';
import { quietModelName } from '../composer/models';
import { START_FAILURE } from '@idx/protocol/config-start-failure';
import { useFailedStarts } from '../startfailure/failedStarts';
import { distinctPreview, modeBadge, previewLine, rowDetail } from './rowDetail';
import { Age, ModeBadge } from './marks';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { buildChatActions, type ChatAction, chatFacts } from '../chat/chatActions';
import { buildChatMenu } from '../chat/chatMenu';
import { useChatActionOps } from '../chat/useChatActionOps';
import { agentOf, modeForProject } from '../store/modes';
import { usePrefs } from '../theme/prefs';
import { useOpenInTerminalConfirm } from '../chat/OpenInTerminalConfirm';
import { TurnTag } from '../chat/TurnTag';
import { useQuietMark } from '../chat/quietMotion';
import { ObserverMark } from './ObserverMark';
import { SubagentTree } from '../subagents/SubagentTree';
import { useTurn } from '../store/useTurn';
import { setSmartTag, useSmartTag } from './smartTag';
import { useChatAttention } from '../store/attention';
import { glyphOfRisk, worstRisk } from '../chat/risk';
import { aboutLine, aboutPlacement, labelsMeta, rowLineParts, withLabelTicket } from './aboutLine';
import { useSimpler } from '../store/labs';

/** ticket 599 / 617: the rail colour comes from ATTENTION_VISUAL (ui/attentionVisual.ts): amber for a blocker, red for an error, nothing else. */

const copy = (text: string, what: string) => {
  void navigator.clipboard?.writeText(text).then(
    () => toast({ title: `Copied ${what}` }),
    () => toast({ title: `Couldn't copy ${what}`, tone: 'error' }),
  );
};

/** The row's quick actions: the same menu from the hover ⋯ and from a right-click. Labels, keys and dimming come from the one chat-actions builder (ticket 529). */
function sessionMenu(acts: ChatAction[], inFront: boolean, order: MenuEntry[], extra: MenuEntry[]): MenuEntry[] {
  // ticket 632 (menus audit ticket 635): the one chat menu, the same list as the chat header's ⋯.
  return buildChatMenu(acts, { inFront, order, extra });
}

/** ticket 529: a chat's sidebar menu (a row under a project, or a chat with no project): the one builder, laid out for the sidebar. */
export function sessionRowEntries(a: {
  store: ReturnType<typeof useIdxStore>; actions: ReturnType<typeof useActions>; makeOps: ReturnType<typeof useChatActionOps>; session: Session; inFront: boolean;
  rename: () => void; openColumn: (() => void) | null; order: MenuEntry[];
  /** Rows only this list has (a chat with no project: Move to a project…), before Archive. */
  extra?: MenuEntry[];
}): MenuEntry[] {
  const { session } = a;
  const facts = chatFacts(a.store.getState(), session.id, { inFront: a.inFront, resume: resumeCommand(session) });
  const acts = facts ? buildChatActions('sidebar', facts, a.makeOps(session.id, {
    rename: a.rename, openColumn: a.openColumn, copyId: () => copy(session.id, 'Chat ID'),
    copyResume: () => { const r = resumeCommand(session); if (r) copy(r, 'resume command'); },
  })) : [];
  return sessionMenu(acts, a.inFront, a.order, a.extra ?? []);
}

/**
 * A chat row (ticket 382 level 3 of the sidebar: section > project > chat): status glyph at the left, the title in normal weight, the mode
 * badge only when it differs from the project's, the time since the last activity; one meta line (model / agent when not the default,
 * then what it is doing or said last) only when it says more than the title.
 * `reorder` (ticket 298): the group this row sits in and the group as shown; without it the row is not movable (Home, search results).
 * `nested`: under a project row (its glyph lines up under the project's icon).
 */
export function SessionRow({ session, active, slim = false, nested = false, now, onSelect, reorder }: { session: Session; active: boolean; slim?: boolean; nested?: boolean; now: number; onSelect: () => void; reorder?: RowReorder }) {
  const unread = useIdx((s) => isUnread(s, session.id));
  // ticket 617 / ticket 630: the row draws the ONE attention state (store/attention.ts) through the ONE visual map (ui/attentionVisual.ts):
  // needs_you (amber / red, with the request's risk shape), running (a still ring: one spinner only, in the chat header), new reply (an ink dot), quiet.
  const attn = useChatAttention(session.id);
  // ticket 585: a chat waiting on a request shows the shape of its most serious one (the glyph's label stays "Needs you").
  const worst = useIdx((st) => (attn.state === 'needs_you' ? worstRisk(st.permissions[session.id]) : null));
  // ticket 887: the dot is one pure mapping (rowDot.ts): a chat that needs you never wears the grey idle dot.
  const failedStart = useFailedStarts((s) => s.bySession[session.id]);
  const limitTip = useLimitTip(session.profileId, session.model);
  const glyph = rowDot({ status: session.status, attn, riskGlyph: attn.state === 'needs_you' && attn.reason === 'approve' && worst ? glyphOfRisk(worst) : null, unread, startFailed: failedStart !== undefined, limitTip, failedLabel: START_FAILURE.copy.sidebarState });
  // ticket 942: a working row's mark stands still once its work is not visibly going on (CLI not running, or quiet for a while).
  const quietMark = useQuietMark(session.id, glyph.kind === 'running' || glyph.kind === 'working');
  // ticket 502: whose turn it is (the same answer as the chat header).
  const turn = useTurn(session.id, now);
  // ticket 599: what the chat is about, cut from the first and latest message you wrote (rules only). Off in Settings = the row as before.
  // ticket 737 (Simpler layout): ONE line under the title (what the chat did, else what you asked), one switch (`prefs.rowLine`); the title stays the title.
  const simpler = useSimpler();
  const rowLineOn = usePrefs((p) => p.rowLine !== false);
  const legacyAboutOn = usePrefs((p) => p.chatAboutLine !== false);
  const aboutOn = simpler ? rowLineOn : legacyAboutOn;
  const aboutChars = usePrefs((p) => resolveAboutChars(p.chatAboutChars));
  // ticket 617: row details (Settings ▸ General ▸ Sidebar).
  const showModel = usePrefs((p) => p.showRowModel !== false);
  const showMeta = useItemShown('rowMeta');
  const showMode = useItemShown('modeBadge');
  const cliName = useIdx((s) => { const a = agentOfSession(session, s.profiles); return a ? cliMarkLabel(a, session, s.profiles, s.models) : ''; });
  const placement = aboutPlacement(session);
  const models = useIdx((s) => s.models);
  const profileModel = useIdx((s) => s.profiles.find((p) => p.id === session.profileId)?.model ?? null);
  const projectModel = usePreferredModel(session.projectId);
  // ticket 382: the mode a new chat in this project starts in; the row names its own mode only when it differs.
  const inheritedMode = usePrefs(() => modeForProject(session.projectId, agentOf(session.kind)));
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
  const store = useIdxStore();
  const makeOps = useChatActionOps(handoff);
  // ticket 232: a started chat whose CLI is not running reads as stopped (a quiet outline, not a filled dot).
  const live = useIdx((s) => s.live[session.id] === true);
  // ticket 314: a chat whose account has reached a plan limit says so on its dot (limitTip, folded into rowDot).
  const branch = useBranchBadge(session.id);
  const stopped = !live && session.providerSessionId !== undefined && session.kind !== 'shell' && !session.handoff && (glyph.kind === 'idle' || glyph.kind === 'done' || glyph.kind === 'unread');
  // ticket 422: cut off by a restart: the same quiet outline as a stopped chat (one shape for "not running"), its tooltip says why.
  const interrupted = session.restartInterrupt !== undefined && (glyph.kind === 'idle' || glyph.kind === 'done' || glyph.kind === 'unread');
  // ticket 217: a wide window (the sidebar is wider too) gives each chat a second line: what it is doing, or how it ended.
  const wide = useMediaQuery(`(min-width: ${LAYOUT.wide.minWidth}px)`);
  // ticket 608: the about line follows the wide-window rule of the preview below: a window under the wide threshold keeps one-line rows (no about line there).
  const about = useIdx((s) => (aboutOn && wide && !slim ? aboutLine(session, s.messages[session.id], aboutChars) : ''));
  // ticket 531: a chat whose start failed says so in its row (the failure screen has the exits); Remove is in the row menu (Archive).
  const preview = useIdx((s) => (wide && !slim ? (failedStart ? `${START_FAILURE.copy.sidebarState}: ${START_FAILURE.kinds[failedStart.kind].title}` : previewLine(session, s.messages[session.id], s.permissions[session.id], LISTS.previewChars)) : ''));
  const detail = useMemo(
    () => (slim ? [] : rowDetail(session, { models, projectModel, profileModel })),
    [slim, session, models, projectModel, profileModel],
  );
  const modelBit = !slim && showModel ? quietModelName(session.model, models) : null;
  const mode = slim ? null : modeBadge(session.permissionMode, inheritedMode);
  const activeTag = useSmartTag();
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
  // ticket 599: an auto title gives line 1 to the about line; a name you gave, a CLI title and a pinned chat keep it (the line goes beneath).
  const named = sessionLabel(session);
  const title = !simpler && about && placement === 'title' ? withLabelTicket(session, about) : named;
  // ticket 382 one repeated-preview rule: the meta line never repeats the title.
  const said = preview ? distinctPreview(title, preview) : '';
  const beneath = about && (simpler || placement === 'beneath') ? distinctPreview(title, about) : '';
  // ticket 702: the "did" line and a ticket line 1 does not name (rules only, read by the host; off with the about line).
  const labelsText = aboutOn && wide && !slim ? labelsMeta(session, title) : '';
  const meta = [modelBit && !detail.some((d) => d.text === modelBit) ? modelBit : '', ...detail.map((d) => d.text), beneath, labelsText, said].filter(Boolean);
  // ticket 737: the row line is the "did" line when the chat changed something, else the about line; everything else is hover text.
  // ticket 885: purpose first (what the chat is for), the did facts after it, smaller; the facts never replace the purpose.
  const line = rowLineParts(simpler ? beneath : '', simpler ? labelsText : '');
  const rowLine = [line.purpose, line.facts].filter(Boolean).join(CHAT_LABELS.copy.sep);
  const showLine = simpler ? rowLine !== '' : meta.length > 0 && showMeta;
  // ticket 617: the row shows title, a quiet age and a mark only when it needs you; the CLI mark, the second line and the mode badge are
  // Settings ▸ General ▸ Sidebar switches (CLI mark and second line off by default). Whatever is hidden is in the row's hover text.
  const smartHover = [session.smart?.summary, session.smart ? `${SMART_TITLES.copy.updatedWhen}` : ''].filter(Boolean).join(' · ');
  const hoverText = simpler
    ? [named, smartHover, cliName, modelBit ?? '', ...meta.filter((m) => m !== rowLine)].filter(Boolean).join(' \u00b7 ')
    : [named, smartHover, cliName, ...(showMeta ? [] : meta), modelBit ?? ''].filter(Boolean).join(' \u00b7 ');
  return (
    <div className={cn('group relative', DROP_LINE)} data-menu-open={menuOpen || undefined} data-chat-row={session.id} {...target}>
      <button
        type="button"
        aria-current={active || undefined}
        onClick={onSelect}
        title={slim || (!simpler && showMeta) ? undefined : hoverText}
        // ticket 180: double-click the title to rename it (Enter saves, Esc cancels).
        onDoubleClick={() => setRenaming(true)}
        // ticket 66: drag the chat out of the window to open it in its own window.
        {...dragOutProps(title, popOut, canColumn ? session.id : undefined, reorder ? { list: reorder.list, id: session.id } : undefined)}
        onContextMenu={(e) => { e.preventDefault(); setMenuOpen(true); }}
        // ticket 614: a mouse click selects with the quiet background only; the focus ring is for the keyboard.
        onPointerDown={(e) => e.currentTarget.setAttribute('data-pointer', '')}
        onBlur={(e) => { if (document.hasFocus()) e.currentTarget.removeAttribute('data-pointer'); }} // ticket 925: a window switch keeps the mark
        onKeyDown={(e) => { e.currentTarget.removeAttribute('data-pointer'); if (isContextMenuKey(e)) { e.preventDefault(); setMenuOpen(true); } }}
        className={cn(
          'flex min-h-control-sm w-full flex-col justify-center gap-px rounded-md py-1 pr-2 text-left transition-quick',
          nested ? 'pl-8.5' : 'pl-2.5',
          // ticket 424: selected = the raised surface (the same language as the tab in front), quiet but unmistakable.
          active ? 'bg-sidebar-row-active shadow-none' : 'hover:bg-sidebar-row-hover',
        )}
      >
        <span className="flex min-w-0 items-start gap-2">
          <StatusGlyph kind={glyph.kind} label={interrupted ? `${glyph.label}, ${RESTART_RESUME.copy.glyphLabel}` : stopped ? `${glyph.label}, ${CHAT_STOP.copy.stoppedLabel}` : glyph.label} hollow={stopped || interrupted} quiet={quietMark} {...(interrupted || stopped || limitTip || quietMark ? { title: [interrupted ? RESTART_RESUME.copy.glyphTitle : stopped ? CHAT_STOP.copy.stoppedTitle : quietMark ? MOTION_RULES.quietTitle : STATUS_HINTS[glyph.kind], limitTip].filter(Boolean).join(' · ') } : {})} />
          <Truncate lines={2} text={title} full={!simpler && about && placement === 'title' ? undefined : session.titleFull} className={cn('flex-1 text-sm leading-snug', slim ? 'text-sidebar-muted-foreground' : active ? 'text-foreground-strong' : 'text-sidebar-foreground')} />
          {slim ? null : <BranchBadge sessionId={session.id} />}
          {poppedViewId ? <PictureInPicture2 aria-label="Open in its own window" className="size-icon-status shrink-0 text-sidebar-muted-foreground" /> : null}
          {/* ticket 82: the chat is continuing in a terminal (ticket 77 handoff); the composer says so too. */}
          {session.handoff ? <SquareTerminal aria-label="Continuing in terminal" data-handoff className="size-icon-status shrink-0 text-sidebar-muted-foreground" /> : null}
          {/* ticket 609: the turn tag is its own shrinking item (its cause text truncates first); the trail after it never shrinks, so the mark, the mode chip and the time can never overlap or be cut. Under a 16rem sidebar the tag is left out (the glyph, rail and tooltip say it; ticket 645: above it the tag is the one-word reason, so the title keeps its room) and the chip drops its icon, so the three fixed parts fit at the narrowest splitter. */}
          {/* ticket 755: one mark per blocked row, its dot (no rail, no cause word: the Needs you list says what it needs). The tag is only your come-back flag. */}
          {slim || !turn || !turn.flagged ? null : <span data-row-turn className="hidden min-w-0 @3xs:flex shrink-[4] justify-end"><TurnTag info={turn} variant="row" now={now} /></span>}
          {/* The ⋯ sits in the reserved end slot. The time stays (Cursor keeps duration on the row). */}
          <span data-row-trail className="flex shrink-0 items-center justify-end gap-1 @3xs:gap-1.5 pr-6 text-xs text-sidebar-subtle-foreground">
            {slim ? null : <ObserverMark sessionId={session.id} now={now} />}
            {mode && showMode ? <span className="inline-flex"><ModeBadge info={mode} neutral /></span> : null}
            {/* ticket 609: one place for the CLI mark on every row: in the trail, right before the time. */}
            <CliMark session={session} always />
            {session.pinned ? <Pin aria-label="Pinned" role="img" className="size-icon-status"><title>Pinned</title></Pin> : null}
            <span className="shrink-0"><Age at={attn.state === 'needs_you' && attn.since !== null ? attn.since : activityAt(session)} now={now} {...(attn.state === 'needs_you' && attn.since !== null ? { what: 'Waiting since' } : {})} /></span>
          </span>
        </span>
        {showLine ? (
          <span data-preview data-row-line={simpler || undefined} className="flex min-w-0 pl-5">
            {simpler && line.purpose && line.facts ? (
              <>
                <Truncate text={line.purpose} className="min-w-0 flex-1 text-xs text-sidebar-muted-foreground" />
                <span data-row-facts className="ml-1.5 hidden max-w-[45%] shrink-0 truncate text-xs tabular-nums text-sidebar-muted-foreground @3xs:inline">{line.facts}</span>
              </>
            ) : (
              <Truncate text={simpler ? rowLine : meta.join(' · ')} className={cn('min-w-0 flex-1 text-xs', !simpler && attn.state === 'needs_you' && said ? 'text-warning-foreground' : 'text-sidebar-muted-foreground')} />
            )}
          </span>
        ) : null}
        {session.smart && session.smart.tags.length > 0 ? (
          <span data-smart-tags className="flex min-w-0 flex-wrap items-center gap-1 pl-5">
            {session.smart.tags.map((tag) => (
              <span key={tag} role="button" tabIndex={0} data-smart-tag={tag} aria-pressed={activeTag === tag} title={SMART_TITLES.copy.filterTag(tag)}
                onClick={(e) => { e.stopPropagation(); e.preventDefault(); setSmartTag(tag); }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); e.preventDefault(); setSmartTag(tag); } }}
                className="rounded-full bg-sidebar-row-hover px-1.5 text-xs text-sidebar-muted-foreground hover:text-sidebar-foreground">
                {tag}
              </span>
            ))}
            <span className="text-xs text-sidebar-subtle-foreground">{SMART_TITLES.copy.updatedWhen}</span>
            <Age at={session.smart.updatedAt} now={now} />
          </span>
        ) : null}
      </button>
      {/* ticket 704: the chat's sub-agents and background jobs, a closed fold under the row (absent when the CLI reported none). */}
      {slim ? null : <SubagentTree session={session} nested={nested} />}
      <RowActions label="Chat actions" menuOpen={menuOpen} onMenuOpenChange={setMenuOpen} dotsRef={dots} className="top-1.5"
        entries={() => sessionRowEntries({ store, actions, makeOps, session, inFront: active, rename: () => setRenaming(true), openColumn, order: reorder ? moveEntries(reorder.visible, session.id, (to) => move(session.id, to)) : [],
          extra: branch?.copy ? [{ kind: 'item', id: 'remove-copy', label: WORKTREE_TASK.copy.remove, icon: Trash2, onSelect: () => useRemoveCopy.getState().open(session.id) }] : [] })} />
      {handoff.dialog}
    </div>
  );
}
