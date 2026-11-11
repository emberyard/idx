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
import { useBranchBadge } from '../chat/branchBadge';
import { PrMeta } from '../ship/PrMeta';
import { usePr } from '../ship/usePr';
import { shipMenuEntries } from '../ship/shipMenu';
import { useRemoveCopy } from '../chat/WorktreeDialogs';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { type RefObject, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MoveTo } from './manualOrder';
import { cn } from '../lib/cn';
import { isContextMenuKey } from '../lib/dom';
import { type GlyphKind, type MenuEntry, toast, Truncate } from '../ui';
import { InlineEdit } from '../ui/InlineEdit';
import { agentOfSession, CliMark, cliMarkLabel } from '../ui/CliMark';
import { useItemShown } from './layout';
import { rowDot } from './rowDot';
import { usePreferredModel } from '../composer/modelPrefs';
import { quietModelName } from '../composer/models';
import { START_FAILURE } from '@idx/protocol/config-start-failure';
import { useFailedStarts } from '../startfailure/failedStarts';
import { distinctPreview, modeBadge, previewLine, rowDetail } from './rowDetail';
import { Age, ChatMark, ModeBadge, STATE_WORD, StateWord } from './marks';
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
import { aboutLine, aboutPlacement, labelsMeta, withLabelTicket } from './aboutLine';
import { useSimpler } from '../store/labs';
import { ICON_SLOT, ROW_PAD, ROW_PAD_NESTED, TRAIL } from './geometry';
import { rowTitleFor } from './rawTitle';

/** ticket 599 / 617: the rail colour comes from ATTENTION_VISUAL (ui/attentionVisual.ts): amber for a blocker, red for an error, nothing else. */

const copy = (text: string, what: string) => {
  void navigator.clipboard?.writeText(text).then(
    () => toast({ title: `Copied ${what}` }),
    () => toast({ title: `Couldn't copy ${what}`, tone: 'error' }),
  );
};

/** The row's quick actions: the same menu from the hover ⋯ and from a right-click. Labels, keys and dimming come from the one chat-actions builder (ticket 529). */
function sessionMenu(acts: ChatAction[], inFront: boolean, order: MenuEntry[], extra: MenuEntry[], ship?: MenuEntry[]): MenuEntry[] {
  // ticket 632 (menus audit ticket 635): the one chat menu, the same list as the chat header's ⋯.
  return buildChatMenu(acts, { inFront, order, extra, ...(ship ? { ship } : {}) });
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
  return sessionMenu(acts, a.inFront, a.order, a.extra ?? [], shipMenuEntries(session.id, () => a.actions.openPanel('diff')));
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
  const messagesHere = useIdx((s) => s.messages[session.id]); // ticket 1176 (SB11): the first ask names a chat whose title is a raw id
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
  // ticket 1159: the title has priority over the state word. Needs you (and Limit) always show their word; Working, Failed and Done drop theirs
  // (the icon stays, the word moves to the hover text) while the title would otherwise be cut.
  const rowBtn = useRef<HTMLDivElement | null>(null);
  const markKind: GlyphKind = stopped || interrupted ? 'idle' : glyph.kind;
  // ticket 1176: a waiting chat is also in the pinned Needs you group (the one list, store/attention.ts), which says it: here the row keeps its mark and age, not the word, so the title is cut once.
  const pinnedAbove = attn.state === 'needs_you';
  const stateWord = STATE_WORD[markKind]?.word ?? '';
  const droppable = stateWord !== '' && stateWord !== 'Needs you' && stateWord !== 'Limit';
  // ticket 1183: the PR number and a quiet mode badge yield after the word: a title is never covered by chips (branch and PR are in the hover text and the chat header).
  const pr = usePr(session.id, { ask: false }).pr;
  const hasChips = (pr !== null && pr !== undefined && pr.state === 'OPEN') || (mode !== null && !mode.danger && showMode);
  const yieldLevel = useYieldLevel(rowBtn, droppable, hasChips, mode !== null && mode.danger && showMode, `${stateWord}|${titleKey(session, about)}|${pr?.number ?? 0}|${mode?.label ?? ''}`);
  const dropWord = yieldLevel >= 1;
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
  const fullName = sessionLabel(session);
  const named = rowTitleFor(session, fullName, messagesHere);
  const title = about && placement === 'title' ? withLabelTicket(session, about) : named;
  // ticket 382 one repeated-preview rule: the meta line never repeats the title.
  const said = preview ? distinctPreview(title, preview) : '';
  const beneath = about && (simpler || placement === 'beneath') ? distinctPreview(title, about) : '';
  // ticket 702: the "did" line and a ticket line 1 does not name (rules only, read by the host; off with the about line).
  const labelsText = aboutOn && wide && !slim ? labelsMeta(session, title) : '';
  const meta = [modelBit && !detail.some((d) => d.text === modelBit) ? modelBit : '', ...detail.map((d) => d.text), beneath, labelsText, said].filter(Boolean);
  // ticket 617: the row shows title, a quiet age and a mark only when it needs you; the CLI mark, the second line and the mode badge are
  // Settings ▸ General ▸ Sidebar switches (CLI mark and second line off by default). Whatever is hidden is in the row's hover text.
  const smartHover = [session.smart?.summary, session.smart ? `${SMART_TITLES.copy.updatedWhen}` : ''].filter(Boolean).join(' · ');
  // ticket 1159: a chat row is one line; everything the second line used to say (what it did, the model, the CLI, why it is stopped) is the hover text.
  const stoppedHint = interrupted ? RESTART_RESUME.copy.glyphTitle : stopped ? CHAT_STOP.copy.stoppedTitle : '';
  const chipText = [branch ? branch.branch : '', pr && pr.state === 'OPEN' ? `PR #${pr.number}` : ''].filter(Boolean).join(' \u00b7 ');
  const hoverText = [fullName, stateWord, smartHover, cliName, modelBit ?? '', ...meta, chipText, stoppedHint].filter(Boolean).join(' \u00b7 ');
  return (
    // ticket 1176 (overlap): the row is the button plus its trailing meta side by side (a wrapping flex row); the hover actions overlay the meta, never the button.
    <div ref={rowBtn} className={cn('group relative flex flex-wrap items-start rounded-md transition-quick', DROP_LINE, active ? 'bg-sidebar-row-active shadow-none' : 'state-fill')} data-menu-open={menuOpen || undefined} data-chat-row={session.id} data-chips-yielded={yieldLevel >= 2 || undefined} data-yield={yieldLevel || undefined} title={yieldLevel >= 2 && chipText ? chipText : undefined} {...target}>
      <button
        type="button"
        aria-current={active || undefined}
        onClick={onSelect}
        // ticket 1181 (1b-20): the status sentences are the row's description for screen readers; the sighted tooltip is the title's own (it shows only when the title is cut).
        aria-description={slim ? undefined : hoverText}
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
          'flex min-h-control-sm min-w-0 flex-1 flex-col justify-center rounded-md py-1 pr-1 text-left',
          nested ? ROW_PAD_NESTED : ROW_PAD,
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          {/* ticket 1159: idle (and a stopped or interrupted chat, which used to be a hollow ring) has no mark; its tooltip lives on the row. */}
          <span className={ICON_SLOT}><ChatMark kind={stopped || interrupted ? 'idle' : glyph.kind} label={glyph.label} quiet={quietMark} {...(limitTip || quietMark ? { title: [quietMark ? MOTION_RULES.quietTitle : STATUS_HINTS[glyph.kind], limitTip].filter(Boolean).join(' \u00b7 ') } : {})} /></span>
          <Truncate data-row-title text={title} full={about && placement === 'title' ? undefined : session.titleFull} className={cn('flex-1 text-sm', slim ? 'text-sidebar-muted-foreground' : active ? 'text-foreground-strong' : 'text-sidebar-foreground')} />
          {poppedViewId ? <PictureInPicture2 aria-label="Open in its own window" className="size-icon-status shrink-0 text-sidebar-muted-foreground" /> : null}
          {/* ticket 82: the chat is continuing in a terminal (ticket 77 handoff); the composer says so too. */}
          {session.handoff ? <SquareTerminal aria-label="Continuing in terminal" data-handoff className="size-icon-status shrink-0 text-sidebar-muted-foreground" /> : null}
          {/* ticket 609: the turn tag is its own shrinking item (its cause text truncates first); the trail after it never shrinks, so the mark, the mode chip and the time can never overlap or be cut. Under a 16rem sidebar the tag is left out (the glyph, rail and tooltip say it; ticket 645: above it the tag is the one-word reason, so the title keeps its room) and the chip drops its icon, so the three fixed parts fit at the narrowest splitter. */}
          {/* ticket 755: one mark per blocked row, its dot (no rail, no cause word: the Needs you list says what it needs). The tag is only your come-back flag. */}
          {slim || !turn || !turn.flagged ? null : <span data-row-turn className="hidden min-w-0 @3xs:flex shrink-[4] justify-end"><TurnTag info={turn} variant="row" now={now} /></span>}
        </span>
        {session.smart && session.smart.tags.length > 0 ? (
          <span data-smart-tags className="flex min-w-0 flex-wrap items-center gap-1 pl-8">
            {session.smart.tags.map((tag) => (
              <span key={tag} role="button" tabIndex={0} data-smart-tag={tag} aria-pressed={activeTag === tag} title={SMART_TITLES.copy.filterTag(tag)}
                onClick={(e) => { e.stopPropagation(); e.preventDefault(); setSmartTag(tag); }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); e.preventDefault(); setSmartTag(tag); } }}
                className="inline-flex h-badge items-center rounded-sm bg-sidebar-row-hover px-1.5 text-xs text-sidebar-muted-foreground hover:text-sidebar-foreground">
                {tag}
              </span>
            ))}
            <span className="text-xs text-sidebar-subtle-foreground">{SMART_TITLES.copy.updatedWhen}</span>
            <Age at={session.smart.updatedAt} now={now} />
          </span>
        ) : null}
      </button>
        <span data-row-trail onClick={onSelect} onContextMenu={(e) => { e.preventDefault(); setMenuOpen(true); }}
          className={cn(TRAIL, 'transition-quick group-hover:opacity-0 group-focus-within:opacity-0 group-data-[menu-open]:opacity-0')}>
          {slim ? null : <ObserverMark sessionId={session.id} now={now} />}
          {slim || yieldLevel >= 2 ? null : <span data-row-chip className="inline-flex"><PrMeta sessionId={session.id} /></span>}
          {mode && showMode && (mode.danger || yieldLevel < 2) ? <span data-row-chip={mode.danger ? undefined : ''} className="inline-flex"><ModeBadge info={mode} compact={mode.danger && yieldLevel >= 3} /></span> : null}
          {/* ticket 609: one place for the CLI mark on every row: in the trail, right before the time. */}
          <CliMark session={session} />
          {session.pinned ? <Pin aria-label="Pinned" role="img" className="size-icon-status"><title>Pinned</title></Pin> : null}
          {slim || (droppable && dropWord) || pinnedAbove ? null : <StateWord kind={markKind} />}
          <span className="shrink-0"><Age at={attn.state === 'needs_you' && attn.since !== null ? attn.since : activityAt(session)} now={now} {...(attn.state === 'needs_you' && attn.since !== null ? { what: 'Waiting since' } : {})} /></span>
        </span>
      {/* ticket 704: the chat's sub-agents and background jobs, a closed fold under the row (absent when the CLI reported none). */}
      {slim ? null : <div className="w-full"><SubagentTree session={session} nested={nested} /></div>}
      <RowActions label="Chat actions" menuOpen={menuOpen} onMenuOpenChange={setMenuOpen} dotsRef={dots} className="top-0.5"
        entries={() => sessionRowEntries({ store, actions, makeOps, session, inFront: active, rename: () => setRenaming(true), openColumn, order: reorder ? moveEntries(reorder.visible, session.id, (to) => move(session.id, to)) : [],
          extra: branch?.copy ? [{ kind: 'item', id: 'remove-copy', label: WORKTREE_TASK.copy.remove, icon: Trash2, onSelect: () => useRemoveCopy.getState().open(session.id) }] : [] })} />
      {handoff.dialog}
    </div>
  );
}

/** The gap between a part that yields and the time (the trail's own gap), in layout units the title gets back when the part goes. */
const WORD_GAP = 8;

/** What the title is made of, so the parts are re-judged when it changes. */
const titleKey = (s: Session, about: string): string => `${s.title}|${about}|${s.pinned ? 1 : 0}`;

/**
 * ticket 1183 (was ticket 1159, the state word alone): which row parts yield so the title is never covered. 0 = everything shows; 1 = the state word
 * (Working, Failed, Done) is gone; 2 = the PR number and a quiet mode badge are gone too. The lowest level wins at which the whole title fits, or at
 * least `LAYOUT.sidebarRowMinTitle` px of it stay readable (3 = the Bypass badge keeps its red shield and drops its word, below `sidebarRowMinTitleBypass`). Measured on the row, re-checked when it resizes. Without a layout (tests) it stays 0.
 */
function useYieldLevel(row: RefObject<HTMLElement | null>, droppable: boolean, hasChips: boolean, hasDanger: boolean, key: string): 0 | 1 | 2 | 3 {
  const [level, setLevel] = useState<0 | 1 | 2 | 3>(0);
  const widths = useRef({ word: 0, chips: 0 });
  const now = useRef<0 | 1 | 2 | 3>(0);
  now.current = level;
  useLayoutEffect(() => {
    const el = row.current;
    if (!el || (!droppable && !hasChips && !hasDanger)) { setLevel(0); return; }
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
      const base: 0 | 1 | 2 = ([0, 1, 2] as const).find((l) => room(l) >= need) ?? 2;
      // The Bypass badge is the last to give: below the bare minimum it keeps its red shield and drops its word.
      const pick: 0 | 1 | 2 | 3 = base === 2 && room(2) < Math.min(title.scrollWidth, LAYOUT.sidebarRowMinTitleBypass) ? 3 : base;
      setLevel(pick);
    };
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    const t = el.querySelector('[data-row-title]');
    if (t) ro.observe(t);
    return () => ro.disconnect();
  }, [row, droppable, hasChips, hasDanger, key]);
  return level;
}
