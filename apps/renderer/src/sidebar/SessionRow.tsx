import { useSaidAbove } from '../work/columnOn';
import { useStandsIn } from '../work/standing';
import { useCalmScreen } from '../store/calmScreen';
import { ACTION_COPY, CHAT_LINK, chatReferenceText, CHAT_IDENTITY, CHAT_LABELS, CHAT_STOP, type ChatActionId, LAYOUT, LISTS, MOTION_RULES, PINNED_MARK, RESTART_RESUME, SIDEBAR_COLUMN, SMART_TITLES, resolveAboutChars, STATUS_HINTS } from '#config';
import { useLimitTip } from '../accounts/limit';
import { resumeCommand } from '../lib/resumeCommand';
import { preload } from '../host/preload';
import { activityAt, isUnread, poppedSession, popOutSpecOf, selectActiveSessionId, sessionLabel } from '../store/selectors';
import { dragOutProps, OPEN_NEW_COLUMN, RowActions } from './RowActions';
import { moveEntries } from './moveEntries';
import { DROP_LINE, moveInList, type RowReorder, useReorderTarget } from './reorder';
import type { Session } from '../host/rpc';
import { PictureInPicture2, Pin, SquareTerminal, Trash2 } from 'lucide-react';
import { useBranchBadge } from '../chat/branchBadge';
import { PrMeta } from '../ship/PrMeta';
import { usePr } from '../ship/usePr';
import { shipMenuEntries } from '../ship/shipMenu';
import { useRemoveCopy } from '../chat/WorktreeDialogs';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { useHostSettings } from '../settings/row';
import { type KeyboardEvent, type MouseEvent, type RefObject, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MoveTo } from './manualOrder';
import { cn } from '../lib/cn';
import { isContextMenuKey } from '../lib/dom';
import { Chip, type GlyphKind, type MenuEntry, Row, toast, Tooltip } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { agentOfSession, cliMarkLabel } from '../ui/CliMark';
import { rowDot } from './rowDot';
import { LEAD } from '@idx/protocol/config-lead';
import { type ChildStatus, childStatus, nestDot, useNestFold, useNestRev, workersUnder, workerTaskOf } from './nest';
import { NestFoldLine, NestList } from './NestRows';
import { useSectionIndex } from './sections';
import { usePreferredModel } from '../composer/modelPrefs';
import { quietModelName } from '../composer/models';
import { START_FAILURE } from '@idx/protocol/config-start-failure';
import { useFailedStarts } from '../startfailure/failedStarts';
import { distinctPreview, limitLine, modeBadge, modeHoverLabel, previewLine, rowDetail } from './rowDetail';
import { Age, AgentSlot, LEADING, RestAge, RowMark, rowMarkKind, rowWhenLine, STATE_WORD } from './marks';
import { RowEnd } from './RowEnd';
import { FILE_OVER, useRowFileDrop } from './rowFileDrop';
import { reasonOfGlyph } from './nextUp';
import { ActionLine } from './ActionLine';
import { useNeedsYouWaiting } from '../store/attention';
import { itemShown } from './layout';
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
import { ObserverMark, useRowFinding } from './ObserverMark';
import { BehindMark, useHasBehind } from './BehindMark';
import { useTurn } from '../store/useTurn';
import { setSmartTag, useSmartTag } from './smartTag';
import { useChatAttention } from '../store/attention';
import { glyphOfRisk, worstRisk } from '../chat/risk';
import { aboutLine, labelsMeta, withoutInnerCutMark } from './aboutLine';
import { useSimpler } from '../store/labs';
import { ICON_SLOT, ROW_NESTED, ROW_NESTED_PAD, ROW_UNDER } from './geometry';
import { sectionMenuEntry } from './sections';
import { displayedChatTitle } from './displayedTitle';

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
  const simpler = useSimpler();
  const rowLineOn = usePrefs((p) => p.rowLine !== false);
  const legacyAboutOn = usePrefs((p) => p.chatAboutLine !== false);
  const aboutOn = simpler ? rowLineOn : legacyAboutOn;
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
  const about = useIdx((s) => (aboutOn && wide && !slim ? aboutLine(session, s.messages[session.id], aboutChars) : ''));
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
  // ticket 1159: the title has priority over the state word. Needs you (and Limit) always show their word; Working, Failed and Done drop theirs
  // (the icon stays, the word moves to the hover text) while the title would otherwise be cut.
  const rowBtn = useRef<HTMLDivElement | null>(null);
  const markKind: GlyphKind = stopped || interrupted ? 'idle' : glyph.kind;
  const ownMark = rowMarkKind(markKind);
  // ticket 1329: a lead chat's workers are listed under its row (tree rows only: a row nested under a project, a section or Settled).
  const tree = nested && !slim && !leaf;
  useNestRev();
  const sectionIndex = useSectionIndex();
  const workerKey = useIdx((s) => (tree ? workersUnder(session.id, s, sectionIndex).map((w) => `${w.id}:${childStatus(w, s)}`).join('|') : ''));
  const workers = useMemo(() => (workerKey ? workerKey.split('|').map((p) => { const i = p.lastIndexOf(':'); return { id: p.slice(0, i), status: p.slice(i + 1) as ChildStatus }; }) : []), [workerKey]);
  const nestFold = useNestFold(session.id, workers.map((w) => w.status));
  // Folded, the lead carries the one mark of the workers under it: needs you beats its own mark, a failure shows when it has none.
  const workerDot = workers.length > 0 && !nestFold.open ? nestDot(workers.map((w) => w.status)) : null;
  const rowMark = workerDot === 'needs' ? 'needs' : ownMark ?? (workerDot === 'failed' ? 'failed' : null);
  const markLabel = workerDot !== null && rowMark !== ownMark ? (workerDot === 'needs' ? LEAD.needsYouTitle : LEAD.failedTitle) : glyph.label;
  // ticket 1176: a waiting chat is also in the pinned Needs you group (the one list, store/attention.ts), which says it: here the row keeps its mark and age, not the word, so the title is cut once.
  // ticket 1748: a waiting or failed chat says why at its right edge (Approve, Question, Plan, Failed) in the place the time takes; the amber or red edge and the shape back it up.
  const reason = useIdx((s) => (ownMark === 'needs' || ownMark === 'failed' ? reasonOfGlyph(markKind, s.permissions[session.id]) : null));
  // ticket 1757: a waiting or failed chat draws the action line under its title (the shape and the lead word are on that line); R2 keeps only the quiet marks.
  const wait = useNeedsYouWaiting(session.id);
  // ticket 1903: with the work column on, what it asks is said once, in Needs you at the top; the row keeps its mark. A project's own window has no such group.
  const saidAbove = useSaidAbove();
  const actionLine = wait !== undefined && !slim && workerDot !== 'needs' && !saidAbove;
  const stateWord = STATE_WORD[markKind]?.word ?? '';
  const droppable = false; // ticket 1183: the state word is not drawn on a row (the glyph says it); nothing to drop
  // ticket 1183: the PR number and a quiet mode badge yield after the word: a title is never covered by chips (branch and PR are in the hover text and the chat header).
  const pr = usePr(session.id, { ask: false }).pr;
  const hasChips = pr !== null && pr !== undefined && pr.state === 'OPEN';
  const yieldLevel = useYieldLevel(rowBtn, droppable, hasChips, `${stateWord}|${titleKey(session, about)}|${pr?.number ?? 0}|${modeWord}`);
  // ticket 1176 (SB11): the first ask names a chat whose title is a raw id. Ticket 1259: read as a string, so a streamed token does not redraw the row.
  const title = useIdx((s) => displayedChatTitle(session, s.messages[session.id]));
  // ticket 1496 (H1): the hover text says when the chat was last active and where it stands; the time is drawn at rest unless a state mark is there.
  const ageOn = usePrefs((p) => itemShown(p, 'rowAge'));
  const cliOn = usePrefs((p) => itemShown(p, 'cliMark'));
  const behind = useHasBehind(session.id);
  // ticket 1757: R1 holds the time (the work behind the chat takes its place); a waiting chat counts from when it began to wait.
  const ageAt = attn.state === 'needs_you' && attn.since !== null ? attn.since : activityAt(session);
  const r1 = slim ? null : behind ? <BehindMark sessionId={session.id} /> : ageOn ? <RestAge at={ageAt} now={now} /> : null;
  // ticket 1877: titles first. One slot at the right (state, else pinned, else what runs behind it, else the age). The agent mark stays on every row.
  const calm = useCalmScreen();
  // ticket 1903: a chat is said strongly once. While its row stands in a work group above, this one is its quiet place in the project: no mark, no time, second ink.
  // The selected fill is up there too while a result or a question is dealt with; through ordinary turns it stays here.
  const stands = useStandsIn(calm && nested ? session.id : undefined);
  const mark = stands !== undefined && rowMark === ownMark ? null : rowMark;
  const filled = (active || onScreen) && (stands === undefined || stands === 'working');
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
  const finding = useRowFinding(session.id) !== null && !slim;
  // ticket 1328: a chat stopped at a usage limit says "Limit reached · resets Mon 15:30" once (its own reset time), in place of the state word, the account tip and the raw sentence.
  const limitHover = limitLine(session, now);
  const hoverText = [fullName, place ?? '', limitHover || stateWord, limitHover ? '' : limitTip ?? '', modeWord, smartHover, cliName, modelBit ?? '', ...meta.filter((m) => m !== limitHover), chipText, stoppedHint, fullAsk].filter(Boolean).join(' \u00b7 ');
  // ticket 1191: the chips a squeezed row drops are said in the title's kit tooltip (it was a browser title on the whole row).
  const baseFull = (leaf ? workerTaskOf(session.id) : undefined) ?? session.titleFull;
  const yieldedTip = yieldLevel >= 2 && chipText ? chipText : '';
  const rowFull = slim ? (yieldedTip ? `${baseFull ?? withoutInnerCutMark(title)} \u00b7 ${yieldedTip}` : baseFull)
        // ticket 1830: the title (the tooltip shows it only when the row cuts it), then where and when; never an excerpt of the last message.
    : [baseFull && baseFull !== withoutInnerCutMark(title) ? baseFull : '', yieldedTip, place ?? '', rowWhenLine(activityAt(session), now, '')].filter(Boolean).join(' \u00b7 ');
  // ticket 1353: opening a chat from its row (a click or Enter) puts the caret in its message box, so the next key types.
  return (
    // ticket 1164 (K2): the row is the kit `Row` (list, 28): its outer element carries the reorder target, the yield measure and the data hooks; the meta sits on the Row's right edge and the hover actions overlay it.
    <>
      <Row
        variant="list" size="md" selected={filled} onClick={() => { onSelect(); actions.focusComposer(); }} trailingOnHover={false}
        editor={renaming ? (
          <InlineEdit value={sessionLabel(session)} label="Rename chat" className="w-full" onDone={(next) => {
            setRenaming(false);
            if (next) void actions.renameSession(session.id, next);
            requestAnimationFrame(() => dots.current?.focus());
          }} />
        ) : undefined}
        rootRef={rowBtn} trailingOverlay oneBox={actionLine}
        rootProps={{ 'data-menu-open': menuOpen || undefined, 'data-pinned-row': session.pinned && !(active || onScreen) ? '' : undefined, 'data-chat-row': session.id, 'data-waiting-block': actionLine ? '' : undefined, 'data-limit-wait': limitWaitAt, 'data-chips-yielded': yieldLevel >= 2 || undefined, 'data-yield': yieldLevel || undefined, onPointerEnter: () => setNear(true), onPointerLeave: () => setNear(false), onFocus: () => setNear(true), onBlur: () => setNear(false), ...target } as never}
        // ticket 1746: ONE status mark at the left (needs you, working, failed; nothing for an idle chat, its place stays so titles line up); the agent mark (every chat, the default agent too) is monochrome in a fixed slot at the right, before the time.
        // ticket 1756: the agent mark is the first thing on the row, in a fixed slot (company colours); the state mark sits at the right, before the reason word or the time.
        leading={<AgentSlot session={session} on={cliOn} />}
        trailing={
          <RowActions inRow label="Chat actions" menuOpen={menuOpen} onMenuOpenChange={setMenuOpen} dotsRef={dots}
                  entries={() => sessionRowEntries({ store, actions, makeOps, session, inFront: active, rename: () => setRenaming(true), openColumn, order: reorder ? moveEntries(reorder.visible, session.id, (to) => move(session.id, to)) : [],
                    extra: branch?.copy ? [{ kind: 'item', id: 'remove-copy', label: WORKTREE_TASK.copy.remove, icon: Trash2, onSelect: () => useRemoveCopy.getState().open(session.id) }] : [] })} />
        }
        className={cn('group w-full', DROP_LINE, FILE_OVER)}
        title={withoutInnerCutMark(title)} titleFull={rowFull}
        meta={
          // ticket 1757: the right end is the two fixed columns (RowEnd): R2 the one quiet mark (the waiting shape, the working ring, else the pin), R1 the time (the work behind the chat takes its place);
          // on hover the menu takes R1. What is left of them joins only on hover (words on a row at rest: none), and the title keeps the rest.
          <span className="inline-flex items-center justify-end gap-1.5">
            {place ? <Tooltip bare label={place}><span data-row-place className="hidden max-w-24 truncate text-xs text-sidebar-subtle-foreground">{place}</span></Tooltip> : null}
            <span data-reveal-in className="inline-flex shrink-0 items-center justify-end gap-1.5">
              {poppedViewId ? <PictureInPicture2 aria-label="Open in its own window" className="size-icon-status shrink-0" /> : null}
              {/* ticket 82: the chat is continuing in a terminal (ticket 77 handoff); the composer says so too. */}
              {session.handoff ? <SquareTerminal aria-label="Continuing in terminal" data-handoff className="size-icon-status shrink-0" /> : null}
              {slim || !turn || !turn.flagged ? null : <span data-row-turn className="hidden min-w-0 @3xs:flex shrink-[4] justify-end"><TurnTag info={turn} variant="row" now={now} /></span>}
              {slim ? null : <ObserverMark sessionId={session.id} now={now} />}
              {!slim && yieldLevel < 2 ? <span data-row-chip className={cn('inline-flex', finding && 'empty:hidden')}><PrMeta sessionId={session.id} /></span> : null}
            </span>
            {calm ? <span data-one-slot className="inline-flex shrink-0 items-center gap-1">
              {/* A failed chat keeps its age: when it failed is the next thing asked. Its mark stands before the time, so every time ends on one edge. */}
              <RowEnd r1Replaced dropEmptyR2 {...(mark === 'failed' && !slim && stands === undefined ? {
                r2: <span data-row-mark className="inline-flex"><RowMark kind={mark} label={markLabel} quiet={quietMark} /></span>, r1: <span data-failed-age><RestAge at={ageAt} now={now} /></span>,
              } : { r1: mark ? (
                <span data-row-mark className="inline-flex"><RowMark kind={mark} label={markLabel} quiet={quietMark} /></span>
              ) : session.pinned && !behind ? <Pin role="img" aria-label={PINNED_MARK.label} className="size-icon-status" /> : stands !== undefined && !behind ? null : r1 })} /></span> : <span {...(finding ? { 'data-reveal-out': '' } : {})} className="inline-flex shrink-0"><RowEnd r1Replaced dropEmptyR2
              r2={rowMark && !(actionLine && (rowMark === 'needs' || rowMark === 'failed')) ? (
                <span data-row-mark data-nest-dot={workerDot ?? undefined} className="inline-flex">
                  <RowMark kind={rowMark} label={markLabel} quiet={quietMark} {...(reason && !quietMark ? { reason } : {})} {...(quietMark ? { title: MOTION_RULES.quietTitle } : reason ? { title: SIDEBAR_COLUMN.nextUp.reason[reason] } : {})} />
                </span>
              ) : session.pinned ? <Tooltip bare label={PINNED_MARK.label}><span data-testid="row-pinned-mark" data-row-pinned role="img" aria-label={PINNED_MARK.label} className="inline-flex shrink-0 text-sidebar-subtle-foreground"><Pin aria-hidden className="size-icon-status" /></span></Tooltip> : null}
              r1={r1} /></span>}
            {/* With a Stuck / Failing mark, the hovered row keeps the menu's width free beside it, so its words are never under the button. */}
            {finding ? <span aria-hidden data-reveal-in data-menu-room className="w-(--spacing-sidebar-r1) min-w-(--spacing-sidebar-r1)! shrink-0" /> : null}
          </span>
        }
        controlProps={{
          // Ink2 at rest, ink when selected or unread; the selected row is the kit's one selected fill (Row `selected`), never an outline.
          className: cn(leaf ? ROW_UNDER : nested && ROW_NESTED, LEADING, finding ? '[&_[data-row-body]>.flex-1]:min-w-0' : '[&_[data-row-body]>.flex-1]:min-w-[min(3.5rem,35%)]', 'gap-0 [&_[data-row-meta]]:pl-0 [&_[data-row-meta]]:shrink-0 [&_[data-row-title]]:text-sidebar-muted-foreground', (active || onScreen || (stands === undefined ? unread || rowMark !== null : mark !== null)) && '[&_[data-row-title]]:text-sidebar-foreground'),
          // ticket 1181 (1b-20): the status sentences are the row's description for screen readers; the sighted tooltip is the title's own (it shows only when the title is cut).
          'data-roving': 'chat',
          'aria-description': slim ? undefined : hoverText,
          // ticket 180: double-click the title to rename it (Enter saves, Esc cancels).
          onDoubleClick: () => setRenaming(true),
          // ticket 66: drag the chat out of the window to open it in its own window.
          ...dragOutProps(title, popOut, canColumn ? session.id : undefined, reorder ? { list: reorder.list, id: session.id } : undefined),
          onContextMenu: (e: MouseEvent<HTMLElement>) => { e.preventDefault(); setMenuOpen(true); },
          // A mouse click selects with the quiet background only; the focus ring is for the keyboard (styles.css, ui/focus.ts).
          onKeyDown: (e: KeyboardEvent<HTMLElement>) => { if (isContextMenuKey(e)) { e.preventDefault(); setMenuOpen(true); } },
        }}
      >
      {session.smart && session.smart.tags.length > 0 ? (
        <span data-smart-tags className={cn('flex w-full min-w-0 flex-wrap items-center gap-1 pb-1 pl-8', leaf ? 'ps-4' : nested && ROW_NESTED_PAD)}>
          {session.smart.tags.map((tag) => (
            <Chip key={tag} variant="filter" size="sm" label={tag} selected={activeTag === tag} onClick={() => setSmartTag(tag)} testId={`smart-tag-${tag}`} />
          ))}
          <span className="text-xs text-subtle-foreground">{SMART_TITLES.copy.updatedWhen}</span>
          <Age at={session.smart.updatedAt} now={now} />
        </span>
      ) : null}
      {actionLine && wait ? <ActionLine wait={wait} nested={nested} under={leaf} /> : null}
      {/* ticket 704: the chat's sub-agents and background jobs, a closed fold under the row (absent when the CLI reported none). */}
      </Row>
      {/* ticket 1329: the workers one level in, hung from a guide line. After the row, not inside it: a hover on a worker is not a hover on its lead. */}
      {workers.length > 0 ? (
        <NestList parentId={session.id} label={LEAD.nest.listLabel(fullName)}>
          <NestFoldLine parentId={session.id} open={nestFold.open} text={LEAD.nest.countLabel(workers.length)} label={nestFold.open ? LEAD.nest.hide(workers.length) : LEAD.nest.show(workers.length)} onToggle={() => nestFold.set(!nestFold.open)} />
          {!nestFold.open ? null : workers.map((w) => <NestedWorker key={w.id} id={w.id} now={now} />)}
        </NestList>
      ) : null}
      {handoff.dialog}
    </>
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

/** The gap between a part that yields and the time (the trail's own gap), in layout units the title gets back when the part goes. */
const WORD_GAP = 8;

/** What the title is made of, so the parts are re-judged when it changes. */
const titleKey = (s: Session, about: string): string => `${s.title}|${about}|${s.pinned ? 1 : 0}`;

/**
 * Which row parts yield so the title is never covered. 0 = everything shows; 1 = the state word
 * (Working, Failed, Done) is gone; 2 = the PR number is gone too. The lowest level wins at which the whole title fits, or at
 * least `LAYOUT.sidebarRowMinTitle` px of it stay readable. Measured on the row, re-checked when it resizes. Without a layout (tests) it stays 0.
 */
function useYieldLevel(row: RefObject<HTMLElement | null>, droppable: boolean, hasChips: boolean, key: string): 0 | 1 | 2 {
  const [level, setLevel] = useState<0 | 1 | 2>(0);
  const widths = useRef({ word: 0, chips: 0 });
  const now = useRef<0 | 1 | 2>(0);
  now.current = level;
  useLayoutEffect(() => {
    const el = row.current;
    if (!el || (!droppable && !hasChips)) { setLevel(0); return; }
    const check = () => {
      const title = el.querySelector<HTMLElement>('[data-row-title]');
      if (!title || title.clientWidth === 0) return;
      const word = el.querySelector<HTMLElement>('[data-state-word]');
      if (word && word.offsetWidth > 0) widths.current.word = word.offsetWidth + WORD_GAP;
      const chips = [...el.querySelectorAll<HTMLElement>('[data-row-chip]')].filter((c) => c.offsetWidth > 0);
      if (chips.length > 0) widths.current.chips = chips.reduce((n, c) => n + c.offsetWidth + WORD_GAP, 0);
      const freed = (l: number): number => (l >= 1 && droppable ? widths.current.word : 0) + (l >= 2 && hasChips ? widths.current.chips : 0);
      const room = (l: number): number => title.clientWidth + freed(l) - freed(now.current);
      const need = Math.min(title.scrollWidth, LAYOUT.sidebarRowMinTitle);
      const pick: 0 | 1 | 2 = ([0, 1, 2] as const).find((l) => room(l) >= need) ?? 2;
      setLevel(pick);
    };
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    const t = el.querySelector('[data-row-title]');
    if (t) ro.observe(t);
    return () => ro.disconnect();
  }, [row, droppable, hasChips, key]);
  return level;
}
