import { ACTION_COPY, CHAT_LINK, chatReferenceText, CHAT_IDENTITY, CHAT_LABELS, CHAT_STOP, type ChatActionId, LAYOUT, LISTS, PINNED_MARK, RESTART_RESUME, SMART_TITLES, resolveAboutChars, STATUS_HINTS } from '#config';
import { useLimitTip } from '../accounts/limit';
import { resumeCommand } from '../lib/resumeCommand';
import { preload } from '../host/preload';
import { activityAt, isUnread, poppedSession, popOutSpecOf, selectActiveSessionId, sessionLabel } from '../store/selectors';
import { dragOutProps, OPEN_NEW_COLUMN, RowActions } from './RowActions';
import { moveEntries } from './moveEntries';
import { DROP_LINE, moveInList, type RowReorder, useReorderTarget } from './reorder';
import type { Message, Session } from '../host/rpc';
import { PictureInPicture2, Pin, SquareTerminal, Trash2 } from 'lucide-react';
import { useBranchBadge } from '../chat/branchBadge';
import { PrMeta } from '../ship/PrMeta';
import { usePr } from '../ship/usePr';
import { shipMenuEntries } from '../ship/shipMenu';
import { useRemoveCopy } from '../chat/WorktreeDialogs';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { useHostSettings } from '../settings/row';
import { type KeyboardEvent, type MouseEvent, useContext, useMemo, useRef, useState } from 'react';
import type { MoveTo } from './manualOrder';
import { cn } from '../lib/cn';
import { isContextMenuKey } from '../lib/dom';
import { Chip, type GlyphKind, type MenuEntry, Row, toast } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { agentOfSession, cliMarkLabel } from '../ui/CliMark';
import { rowDot } from './rowDot';
import { LEAD } from '@idx/protocol/config-lead';
import { helperLeaves } from './helperLeave';
import { SidebarHold } from './stableOrder';
import { buildIdleFacts } from './useIdleHide';
import { useIdleRuns } from '../store/idleHide';
import { type ChildStatus, childStatus, nestDot, useNestFold, useNestRev, workersUnder, workerTaskOf } from './nest';
import { NestList } from './NestRows';
import { FoldChevron } from '../ui/Fold';
import { useSectionIndex } from './sections';
import { usePreferredModel } from '../composer/modelPrefs';
import { quietModelName } from '../composer/models';
import { START_FAILURE } from '@idx/protocol/config-start-failure';
import { useFailedStarts } from '../startfailure/failedStarts';
import { distinctPreview, limitLine, modeBadge, modeHoverLabel, previewLine, rowDetail } from './rowDetail';
import { Age, AgentSlot, RowState, rowMarkKind, rowWhenLine, STATE_WORD, useTitleLines } from './marks';
import { FILE_OVER, useRowFileDrop } from './rowFileDrop';
import { useNeedsYouWaiting } from '../store/attention';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { buildChatActions, chatFacts } from '../chat/chatActions';
import { buildChatMenu, buildFullChatMenu } from '../chat/chatMenu';
import { openChatPalette } from '../chat/paletteChat';
import { useChatActionOps } from '../chat/useChatActionOps';
import { agentOf, modeForProject } from '../store/modes';
import { usePrefs } from '../theme/prefs';
import { useOpenInTerminalConfirm } from '../chat/OpenInTerminalConfirm';
import { TurnTag } from '../chat/TurnTag';
import { useQuietMark } from '../chat/quietMotion';
import { BehindMark, useHasBehind } from './BehindMark';
import { useTurn } from '../store/useTurn';
import { setSmartTag, useSmartTag } from './smartTag';
import { useChatAttention } from '../store/attention';
import { glyphOfRisk, worstRisk } from '../chat/risk';
import { aboutLine, labelsMeta, withoutInnerCutMark } from './aboutLine';
import { messageFacts } from '../chat/messageFacts';
import { CHAT_ROW, ROW_NESTED, ROW_UNDER } from './geometry';
import { sectionMenuEntry } from './sections';
import { displayedChatTitle, wholeTitle } from './displayedTitle';
import { itemShown } from './layout';

/** ticket 599 / 617: the rail colour comes from ATTENTION_VISUAL (ui/attentionVisual.ts): amber for a blocker, red for an error, nothing else. */

const copy = (text: string, what: string) => {
  void navigator.clipboard?.writeText(text).then(
    () => toast({ title: `Copied ${what}` }),
    () => toast({ title: `Couldn't copy ${what}`, tone: 'error' }),
  );
};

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
    rename: a.rename, openColumn: a.openColumn, copyId: () => { const ref = chatReferenceText(session.title, session.id); if (ref) copy(ref, CHAT_LINK.copy.copiedWhat); },
    copyResume: () => { const r = resumeCommand(session); if (r) copy(r, 'resume command'); },
  })) : [];
  // ticket 1264 (part 2): every chat menu can move the chat into a section the person made.
  // ticket 1600: the row menu is the short one (same top rows as the header) plus All actions...; the old long list is the palette's chat actions.
  const x = { inFront: a.inFront, order: a.order, extra: [sectionMenuEntry([session.id]), ...(a.extra ?? [])], ship: shipMenuEntries(session.id, () => a.actions.openPanel('diff')), surface: 'sidebar' as const };
  return buildChatMenu(acts, { ...x, allActions: () => openChatPalette(a.actions, session.id, buildFullChatMenu(acts, x)) });
}

/** The about line reads only what was asked: the same list while a reply streams, so it is not worked out again per word. */
const factsOf = (list: readonly Message[] | undefined): readonly Message[] | undefined => (list ? messageFacts(list) : undefined);

/**
 * A chat row (ticket 382 level 3 of the sidebar: section > project > chat): status glyph at the left, the title in normal weight, the mode
 * badge only when it differs from the project's, the time since the last activity; one meta line (model / agent when not the default,
 * then what it is doing or said last) only when it says more than the title.
 * `reorder` (ticket 298): the group this row sits in and the group as shown; without it the row is not movable (Home, search results).
 * `nested`: under a project row (its glyph lines up under the project's icon).
 */
export function SessionRow({ session, active: activeIn, slim = false, nested = false, leaf = false, now, onSelect, reorder, place }: { session: Session; active: boolean; slim?: boolean; nested?: boolean; /** ticket 1329: a row already listed under its lead; it has no rows under it. */ leaf?: boolean; now: number; onSelect: () => void; reorder?: RowReorder | undefined; /** ticket 1264: the chat's project, quiet at the right (a row out of its project group: Pinned). */ place?: string | undefined }) {
  // The same open chat can also sit in Needs you. Both rows may look selected; only the Needs you row is current.
  // ticket 1259: on Inbox, Projects, Activity or Settings the nav row is the selection; no chat row stays selected under it.
  const onChat = useIdx((s) => s.view === 'chat');
  const active = activeIn && onChat;
  // ticket 1273: every chat on screen (side by side) reads as selected; the focused one also carries the accent mark.
  const onScreen = useIdx((s) => { const c = s.activeProjectId === session.projectId ? s.columns[session.projectId] : undefined; return !!c && c.slots.length > 1 && c.slots.includes(session.id); }) && onChat;
  const unread = useIdx((s) => isUnread(s, session.id));
  // ticket 617 / ticket 630: the row draws the ONE attention state (store/attention.ts) through the ONE visual map (ui/attentionVisual.ts):
  // needs_you (amber / red, with the request's risk shape), running (a still ring: one spinner only, in the chat header), new reply (an ink dot), quiet.
  const attn = useChatAttention(session.id);
  // ticket 585: a chat waiting on a request shows the shape of its most serious one (the glyph's label stays "Needs you").
  const worst = useIdx((st) => (attn.state === 'needs_you' ? worstRisk(st.permissions[session.id]) : null));
  // ticket 887: the dot is one pure mapping (rowDot.ts): a chat that needs you never wears the grey idle dot.
  const failedStart = useFailedStarts((s) => s.bySession[session.id]);
  const limitTip = useLimitTip(session.profileId, session.model, session.id);
  // ticket 897: the host continues this chat at its limit reset (the time, for the row's own mark and the live checks).
  const limitWaitAt = useIdx((s) => (s.resumeAt[session.id]?.state === 'waiting' ? s.resumeAt[session.id]!.at : undefined));
  const glyph = rowDot({ status: session.status, attn, riskGlyph: attn.state === 'needs_you' && attn.reason === 'approve' && worst ? glyphOfRisk(worst) : null, unread, startFailed: failedStart !== undefined, limitTip, failedLabel: START_FAILURE.copy.sidebarState, lastError: session.lastError ?? null });
  // ticket 942: a working row's mark stands still once its work is not visibly going on (CLI not running, or quiet for a while).
  const quietMark = useQuietMark(session.id, glyph.kind === 'running' || glyph.kind === 'working');
  // ticket 502: whose turn it is (the same answer as the chat header).
  const turn = useTurn(session.id, now);
  // ticket 599: what the chat is about, cut from the first and latest message you wrote (rules only). Off in Settings = the row as before.
  // ticket 737 (Simpler layout): ONE line under the title (what the chat did, else what you asked), one switch (`prefs.rowLine`); the title stays the title.
  const aboutOn = usePrefs((p) => p.rowLine !== false);
  const aboutChars = usePrefs((p) => resolveAboutChars(p.chatAboutChars));
  // ticket 617: row details (Settings ▸ General ▸ Sidebar).
  const showModel = usePrefs((p) => p.showRowModel !== false);
  const cliName = useIdx((s) => { const a = agentOfSession(session, s.profiles); return a ? cliMarkLabel(a, session, s.profiles, s.models) : ''; });
  const models = useIdx((s) => s.models);
  const profileModel = useIdx((s) => s.profiles.find((p) => p.id === session.profileId)?.model ?? null);
  const projectModel = usePreferredModel(session.projectId);
  // ticket 382: the mode a new chat in this project starts in; the row names its own mode only when it differs.
  const inheritedMode = usePrefs(() => modeForProject(session.projectId, agentOf(session.kind)));
  const actions = useActions();
  const poppedViewId = useIdx((s) => poppedSession(s, session.projectId, session.id)?.id ?? null);
  // ticket 217: the chat is of the project in front and the window has room for columns.
  const canColumn = useIdx((s) => s.columnFit >= 2 && s.activeProjectId === session.projectId && s.view === 'chat');
  // While chats can stand together here a row can be dropped there; the chat area says so when it is another project's.
  const canPlace = useIdx((s) => s.chatArea !== null && s.view === 'chat');
  const openColumn = canColumn ? () => actions.openInColumn(session.id) : null;
  const dots = useRef<HTMLButtonElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const move = (id: string, to: MoveTo) => { if (reorder) moveInList(actions, reorder.list, reorder.visible, id, to); };
  const target = useRowFileDrop(session, useReorderTarget(reorder, session.id, move));
  const handoff = useOpenInTerminalConfirm();
  const store = useIdxStore();
  const makeOps = useChatActionOps(handoff);
  // ticket 232: a started chat whose CLI is not running reads as stopped (a quiet outline, not a filled dot).
  const live = useIdx((s) => s.live[session.id] === true);
  // ticket 314: a chat whose account has reached a plan limit says so on its dot (limitTip, folded into rowDot).
  // ticket 1915: the branch is only in the hover text and the menu, so a row asks git only while it is pointed at or focused.
  const [near, setNear] = useState(false);
  const branch = useBranchBadge(session.id, near || menuOpen);
  const stopped = !live && session.providerSessionId !== undefined && session.kind !== 'shell' && !session.handoff && (glyph.kind === 'idle' || glyph.kind === 'done' || glyph.kind === 'unread');
  // ticket 422: cut off by a restart: the same quiet outline as a stopped chat (one shape for "not running"), its tooltip says why.
  const interrupted = session.restartInterrupt !== undefined && (glyph.kind === 'idle' || glyph.kind === 'done' || glyph.kind === 'unread');
  // ticket 217: a wide window (the sidebar is wider too) gives each chat a second line: what it is doing, or how it ended.
  const wide = useMediaQuery(`(min-width: ${LAYOUT.wide.minWidth}px)`);
  // ticket 608: the about line follows the wide-window rule of the preview below: a window under the wide threshold keeps one-line rows (no about line there).
  const about = useIdx((s) => (aboutOn && wide && !slim ? aboutLine(session, factsOf(s.messages[session.id]), aboutChars) : ''));
  // ticket 531: a chat whose start failed says so in its row (the failure screen has the exits); Remove is in the row menu (Archive).
  const preview = useIdx((s) => (wide && !slim ? (failedStart ? `${START_FAILURE.copy.sidebarState}: ${START_FAILURE.kinds[failedStart.kind].title}` : previewLine(session, s.messages[session.id], s.permissions[session.id], LISTS.previewChars)) : ''));
  const detail = useMemo(
    () => (slim ? [] : rowDetail(session, { models, projectModel, profileModel })),
    [slim, session, models, projectModel, profileModel],
  );
  const modelBit = !slim && showModel ? quietModelName(session.model, models) : null;
  const held = useHostSettings().data?.approvalBypassHeld ?? BYPASS_HELD.defaultHeld;
  const mode = slim ? null : modeBadge(session.permissionMode, inheritedMode, held);
  const modeWord = modeHoverLabel(session.permissionMode, mode);
  const activeTag = useSmartTag();
  const markKind: GlyphKind = stopped || interrupted ? 'idle' : glyph.kind;
  const ownMark = rowMarkKind(markKind);
  // ticket 1329: a lead chat's workers are listed under its row (tree rows only: a row nested under a project, a section or Settled).
  const tree = nested && !slim && !leaf;
  const workers = useWorkers(session.id, tree, now);
  const nestFold = useNestFold(session.id, workers.map((w) => w.status));
  // Folded, the lead carries the one mark of the workers under it: needs you beats its own mark, a failure shows when it has none.
  const workerDot = workers.length > 0 && !nestFold.open ? nestDot(workers.map((w) => w.status)) : null;
  const rowMark = workerDot === 'needs' ? 'needs' : ownMark ?? (workerDot === 'failed' ? 'failed' : null);
  const markLabel = workerDot !== null && rowMark !== ownMark ? (workerDot === 'needs' ? LEAD.needsYouTitle : LEAD.failedTitle) : glyph.label;
  const stateWord = STATE_WORD[markKind]?.word ?? '';
  // ticket 2030: the state the row says in words. Only a chat that waits on you (or one with a chat under it that does) is worded.
  const needsWord = rowMark === 'needs' && (attn.state === 'needs_you' || workerDot === 'needs');
  // How many chats the row's word stands for (the "more below" line adds these): this one, and the ones waiting in a folded list under it.
  const needsCount = (attn.state === 'needs_you' ? 1 : 0) + (nestFold.open ? 0 : workers.filter((w) => w.status === 'needs').length);
  const pr = usePr(session.id, { ask: false }).pr;
  // ticket 1176 (SB11): the first ask names a chat whose title is a raw id. Ticket 1259: read as a string, so a streamed token does not redraw the row.
  const title = useIdx((s) => wholeTitle(session, displayedChatTitle(session, s.messages[session.id])));
  // ticket 2030: the time is the row's hover text; Settings ▸ Appearance ▸ Time on chat rows puts it back on the row.
  const ageOn = usePrefs((p) => itemShown(p, 'rowAge'));
  const behind = useHasBehind(session.id);
  const popOut = () => (poppedViewId ? void preload().views.focus(poppedViewId) : void actions.popOut(popOutSpecOf(session)));
  // The title is the stored name; the about line always goes beneath it.
  const fullName = sessionLabel(session);
  // ticket 382 one repeated-preview rule: the meta line never repeats the title.
  const said = preview ? distinctPreview(title, preview) : '';
  const beneath = about ? distinctPreview(title, about) : '';
  // ticket 702: the "did" line and a ticket line 1 does not name (rules only, read by the host; off with the about line).
  const labelsText = aboutOn && wide && !slim ? labelsMeta(session, title) : '';
  const meta = [modelBit && !detail.some((d) => d.text === modelBit) ? modelBit : '', ...detail.map((d) => d.text), beneath, labelsText, said].filter(Boolean);
  // ticket 617: the row shows title, a quiet age and a mark only when it needs you; the CLI mark, the second line and the mode badge are
  // Settings ▸ General ▸ Sidebar switches (CLI mark and second line off by default). Whatever is hidden is in the row's hover text.
  const smartHover = [session.smart?.summary, session.smart ? `${SMART_TITLES.copy.updatedWhen}` : ''].filter(Boolean).join(' · ');
  // ticket 1159: a chat row is one line; everything the second line used to say (what it did, the model, the CLI, why it is stopped) is the hover text.
  const stoppedHint = interrupted ? RESTART_RESUME.copy.glyphTitle : stopped ? CHAT_STOP.copy.stoppedTitle : '';
  const chipText = [branch ? branch.branch : '', pr && pr.state === 'OPEN' ? `PR #${pr.number}` : ''].filter(Boolean).join(' \u00b7 ');
  // The short name is line 1 under the wide threshold and when the about line is off. The full first message stays in the hover.
  const fullAsk = session.titleFull && session.titleFull !== fullName ? session.titleFull : '';
  // ticket 1328: a chat stopped at a usage limit says "Limit reached · resets Mon 15:30" once (its own reset time), in place of the state word, the account tip and the raw sentence.
  const limitHover = limitLine(session, now);
  // ticket 2053: a folded lead's word stands for a helper; the description says so, not only the tooltip.
  const hoverText = [fullName, place ?? '', rowMark !== ownMark ? markLabel : '', limitHover || stateWord, limitHover ? '' : limitTip ?? '', modeWord, smartHover, cliName, modelBit ?? '', ...meta.filter((m) => m !== limitHover), chipText, stoppedHint, fullAsk].filter(Boolean).join(' \u00b7 ');
  // ticket 2019: the whole title first, always (a cut row's tooltip showed only "Last activity"), then where and when; never an excerpt of the last message (ticket 1830).
  const baseFull = (leaf ? workerTaskOf(session.id) : undefined) ?? session.titleFull;
  const rowFull = slim ? baseFull : [baseFull ?? withoutInnerCutMark(title), place ?? '', rowWhenLine(activityAt(session), now, '')].filter(Boolean).join(' \u00b7 ');
  // ticket 2053: under its project (not in a group that names the project beside it) the row stands one step in.
  const inTree = nested && !leaf && place === undefined;
  const titleLines = useTitleLines();
  // ticket 2066: ⌘-click keeps the chat in front and opens this one beside it (same project; without room it opens as usual).
  // ticket 1353: opening a chat from its row (a click or Enter) puts the caret in its message box, so the next key types.
  return (
    // ticket 1164 (K2): the row is the kit `Row` (list, 28): its outer element carries the reorder target, the yield measure and the data hooks; the meta sits on the Row's right edge and the hover actions overlay it.
    <>
      <Row
        variant="list" size="sm" selected={active || onScreen} onClick={(e) => { if (e.metaKey && openColumn) { openColumn(); return; } onSelect(); actions.focusComposer(); }} trailingOnHover={false}
        editor={renaming ? (
          <InlineEdit value={sessionLabel(session)} label="Rename chat" className="w-full" onDone={(next) => {
            setRenaming(false);
            if (next) void actions.renameSession(session.id, next);
            requestAnimationFrame(() => dots.current?.focus());
          }} />
        ) : undefined}
        trailingOverlay titleLines={titleLines}
        rootProps={{ 'data-menu-open': menuOpen || undefined, 'data-pinned-row': session.pinned && !(active || onScreen) ? '' : undefined, 'data-chat-row': session.id, 'data-row-needs': needsWord ? needsCount : undefined, 'data-limit-wait': limitWaitAt, onPointerEnter: () => setNear(true), onPointerLeave: () => setNear(false), onFocus: () => setNear(true), onBlur: () => setNear(false), ...target } as never}
        // ticket 2053: the agent's mark leads the row (many agents share one list); what the chat needs or does is said at the right.
        leading={<AgentSlot session={session} />}
        trailing={
          <span className="flex items-center">
            <RowActions inRow label="Chat actions"
              {...(workers.length > 0 ? { newChat: { label: nestFold.open ? LEAD.nest.hide(workers.length) : LEAD.nest.show(workers.length), run: () => nestFold.set(!nestFold.open), icon: <FoldChevron open={nestFold.open} size="sm" />, testId: 'row-helpers', expanded: nestFold.open } } : {})}
              menuOpen={menuOpen} onMenuOpenChange={setMenuOpen} dotsRef={dots}
              entries={() => sessionRowEntries({ store, actions, makeOps, session, inFront: active, rename: () => setRenaming(true), openColumn, order: reorder ? moveEntries(reorder.visible, session.id, (to) => move(session.id, to)) : [],
                extra: branch?.copy ? [{ kind: 'item', id: 'remove-copy', label: WORKTREE_TASK.copy.remove, icon: Trash2, onSelect: () => useRemoveCopy.getState().open(session.id) }] : [] })} />
          </span>
        }
        className={cn('group w-full', DROP_LINE, FILE_OVER)}
        title={withoutInnerCutMark(title)} titleFull={rowFull}
        // At the right, at rest: only the marks this chat has (an agent other than your usual one, popped out, in a terminal, your flag, its PR,
        // work still running behind it, the pin). ticket 2030: they keep their own room, so the menu is all that ever lies over the name.
        meta={
          <span className="inline-flex items-center justify-end [&>*:not(:empty)]:ml-2">
            {/* The project of a row out of its group is said by the name's hover text. */}
            {place ? <span data-row-place className="hidden">{place}</span> : null}
            {poppedViewId ? <PictureInPicture2 aria-label="Open in its own window" className="size-icon-status" /> : null}
            {/* ticket 82: the chat is continuing in a terminal (ticket 77 handoff); the composer says so too. */}
            {session.handoff ? <SquareTerminal aria-label="Continuing in terminal" data-handoff className="size-icon-status" /> : null}
            {slim || !turn || !turn.flagged ? null : <span data-row-turn className="inline-flex"><TurnTag info={turn} variant="row" now={now} /></span>}
            {!slim ? <span data-row-chip className="inline-flex"><PrMeta sessionId={session.id} /></span> : null}
            {behind && !slim ? <BehindMark sessionId={session.id} /> : null}
            {session.pinned ? <Pin role="img" aria-label={PINNED_MARK.label} className="size-icon-status" /> : null}
            {workers.length > 0 ? <span data-nest-count={session.id}>{LEAD.nest.countLabel(workers.length)}</span> : null}
            <RowState kind={rowMark} label={markLabel} quiet={quietMark} title={limitTip ?? (rowMark !== ownMark ? markLabel : undefined)}>{ageOn && !slim ? <Age at={activityAt(session)} now={now} /> : null}</RowState>
          </span>
        }
        controlProps={{
          // Ink2 at rest, ink when selected or unread; the selected row is the kit's one selected fill (Row `selected`), never an outline.
          className: cn(leaf ? ROW_UNDER : inTree && ROW_NESTED, CHAT_ROW, '[&_[data-row-title]]:text-sidebar-muted-foreground', (active || onScreen || unread || (rowMark !== null && rowMark !== 'running')) && '[&_[data-row-title]]:text-sidebar-foreground'),
          // ticket 1181 (1b-20): the status sentences are the row's description for screen readers; the sighted tooltip is the title's own (it shows only when the title is cut).
          'data-roving': 'chat',
          'aria-description': slim ? undefined : hoverText,
          // ticket 180: double-click the title to rename it (Enter saves, Esc cancels).
          onDoubleClick: () => setRenaming(true),
          // ticket 66: drag the chat out of the window to open it in its own window.
          ...dragOutProps(title, popOut, canPlace ? session.id : undefined, reorder ? { list: reorder.list, id: session.id } : undefined),
          onContextMenu: (e: MouseEvent<HTMLElement>) => { e.preventDefault(); setMenuOpen(true); },
          // A mouse click selects with the quiet background only; the focus ring is for the keyboard (styles.css, ui/focus.ts).
          onKeyDown: (e: KeyboardEvent<HTMLElement>) => { if (isContextMenuKey(e)) { e.preventDefault(); setMenuOpen(true); } },
        }}
      >
      {session.smart && session.smart.tags.length > 0 ? (
        <span data-smart-tags className={cn('flex w-full min-w-0 flex-wrap items-center gap-1 pb-1 pl-8', leaf ? 'ps-12' : inTree && 'ps-14')}>
          {session.smart.tags.map((tag) => (
            <Chip key={tag} variant="filter" size="sm" label={tag} selected={activeTag === tag} onClick={() => setSmartTag(tag)} testId={`smart-tag-${tag}`} />
          ))}
          <span className="text-xs text-subtle-foreground">{SMART_TITLES.copy.updatedWhen}</span>
          <Age at={session.smart.updatedAt} now={now} />
        </span>
      ) : null}
      {/* ticket 704: the chat's sub-agents and background jobs, a closed fold under the row (absent when the CLI reported none). */}
      </Row>
      {/* ticket 1329: the workers one level in, hung from a guide line. After the row, not inside it: a hover on a worker is not a hover on its lead. */}
      <WorkerRows leadName={fullName} leadId={session.id} workers={workers} fold={nestFold} deep={inTree} now={now} />
      {handoff.dialog}
    </>
  );
}

/** ticket 1329: the workers listed under a lead, with each one's state. Ticket 2022: finished ones leave; not while the pointer is in the sidebar. */
export function useWorkers(leadId: string, on = true, now = Date.now()): { id: string; status: ChildStatus }[] {
  useNestRev();
  const sectionIndex = useSectionIndex();
  const hours = usePrefs((p) => p.chatIdleHideHours);
  const busy = useIdleRuns((s) => s.busy);
  const holding = useContext(SidebarHold);
  const gone = useRef(new Set<string>());
  const key = useIdx((s) => {
    if (!on) return '';
    const all = workersUnder(leadId, s, sectionIndex);
    if (all.length === 0) return '';
    const facts = buildIdleFacts(s, { now, hours, days: null, busy });
    return all.map((w) => { const status = childStatus(w, s); return `${w.id}:${status}:${helperLeaves(w, status, facts) ? 1 : 0}`; }).join('|');
  });
  return useMemo(() => (key ? key.split('|') : []).flatMap((p) => {
    const [id, status, leaves] = p.split(':') as [string, ChildStatus, string];
    if (leaves === '0') gone.current.delete(id);
    else if (!holding || gone.current.has(id)) { gone.current.add(id); return []; }
    return [{ id, status }];
  }), [key, holding]);
}

/** The workers under a lead's row while its fold is open (the row itself says how many and folds them): the same under a project and in the groups above (ticket 1923). */
export function WorkerRows({ leadId, leadName, workers, fold, deep = false, now }: { leadId: string; leadName: string; workers: readonly { id: string }[]; fold: { open: boolean }; deep?: boolean; now: number }) {
  if (workers.length === 0 || !fold.open) return null;
  return (
    <NestList parentId={leadId} deep={deep} label={LEAD.nest.listLabel(leadName)}>
      {workers.map((w) => <NestedWorker key={w.id} id={w.id} now={now} />)}
    </NestList>
  );
}

/** ticket 1329: one worker under its lead: the same chat row, one level in. */
function NestedWorker({ id, now }: { id: string; now: number }) {
  const x = useIdx((s) => s.sessions[id]);
  const active = useIdx((s) => { const w = s.sessions[id]; return !!w && s.activeProjectId === w.projectId && selectActiveSessionId(s) === id; });
  const actions = useActions();
  if (!x) return null;
  return <SessionRow session={x} now={now} nested leaf active={active} onSelect={() => void actions.openChat(x.projectId, x.id)} />;
}
