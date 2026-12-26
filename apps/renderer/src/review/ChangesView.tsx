import { ACTION_COPY, CHANGED_FILES, PANEL_MENU, keysFor } from '#config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { PANES_ASK } from '@idx/protocol/config-panes';
import { REVIEW, SHIP_UI } from '@idx/protocol/config-review';
import { FileDiff } from 'lucide-react';
import { type CSSProperties, type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangesScope, ReviewComment } from '../host/rpc';
import { cn } from '../lib/cn';
import { useEditor } from '../lib/editor';
import { joinPath } from '../lib/fileUrl';
import { useElementWidth } from '../lib/useElementWidth';
import { plural } from '../lib/format';
import { projectRelative } from '../chat/paths';
import { LineWhyBar, type PickedLine, promptBefore } from '../panel/LineWhy';
import { turnsWithChanges } from '../panel/diff';
import { useActions, useClient, useIdx } from '../store/context';
import { usePanelPopOut } from '../panel/panelPopOut';
import { useFoldRegion } from '../store/foldRegions';
import { poppedElsewhere, selectActiveSessionId } from '../store/selectors';
import { EMPTY_MESSAGES } from '../store/store';
import { PoppedOutStub } from '../views/PoppedOutStub';
import { Button, EmptyState, type MenuEntry, SkeletonList, toast } from '../ui';
import { BodyContext, type BodyCtx, type RevertInfo } from './ctx';
import { STORAGE, VIEW } from './config';
import { DiffBody, type DiffBodyHandle } from './DiffBody';
import { FileList } from './FileList';
import { type DraftTarget, type FileModel, type HunkModel, type Row, flatten, lineAnchor, onlyHunk, revertKeyOf } from './flatten';
import { Counts } from './HunkHeader';
import { PendingComments } from './PendingComments';
import { useViewShown } from '../panel/GroupSlot';
import { ScopeChip, type TurnChoice, ViewTools } from './ScopeBar';
import { ShipBar } from '../ship/ShipBar';
import { markReverted, refreshShip } from '../ship/shipStore';
import { useChanges, useParsed, useReview } from './useChanges';
import { useResync } from '../store/resync';

const C = REVIEW.copy;
const EMPTY = new Set<string>();

// The scope last used in each chat, kept for the session (spec 3: "otherwise the last scope used in this chat").
const lastScope = new Map<string, ChangesScope>();
/** Test hook: forget the scope last used in each chat. */
export function resetScopeMemory(): void { lastScope.clear(); }

const isConflict = (e: unknown): boolean => (typeof e === 'object' && e !== null && (e as { code?: unknown }).code === RpcErrorCode.Conflict) || /changed since|conflict/i.test(e instanceof Error ? e.message : '');
// ticket 1247: a pref never set reads `fallback` (long lines wrap by default, so nothing is cut at the panel's edge).
const readPref = (key: string, fallback = false): boolean => { try { const v = localStorage.getItem(key); return v === null ? fallback : v === '1'; } catch { return fallback; } };
const writePref = (key: string, on: boolean): void => { try { localStorage.setItem(key, on ? '1' : '0'); } catch { /* private window: not remembered */ } };
// the folded files of a chat's Changes view are remembered per chat (a reload brings them back). `null` = never chosen, so a large change may still open folded.
const foldKey = (sessionId: string): string => `idx.changes.folded.${sessionId}`;
function readFolds(sessionId: string | null): ReadonlySet<string> | null {
  if (!sessionId) return null;
  try { const raw = localStorage.getItem(foldKey(sessionId)); const v: unknown = raw === null ? null : JSON.parse(raw); return Array.isArray(v) ? new Set(v.filter((x): x is string => typeof x === 'string')) : null; } catch { return null; }
}
function writeFolds(sessionId: string | null, set: ReadonlySet<string>): void {
  if (!sessionId) return;
  try { localStorage.setItem(foldKey(sessionId), JSON.stringify([...set])); } catch { /* private window: not remembered */ }
}

/** The project's changes, unless popped out into its own window (then shown there only). */
export function ChangesView({ projectId }: { projectId: string }) {
  const popped = useIdx((s) => poppedElsewhere(s, { kind: 'diff', projectId, ref: {} }));
  return popped ? <PoppedOutStub view={popped} /> : <Changes projectId={projectId} />;
}

function Changes({ projectId }: { projectId: string }) {
  const client = useClient();
  const editor = useEditor();
  const sessionId = useIdx((s) => (s.activeProjectId === projectId ? selectActiveSessionId(s) : null));
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const target = useIdx((s) => s.diffTarget);
  const root = useIdx((s) => s.projects[projectId]?.path ?? '');
  const working = useIdx((s) => (sessionId ? s.sessions[sessionId]?.status === 'working' : false));
  const turns = useMemo(() => turnsWithChanges(messages), [messages]);
  const ownTarget = target && target.sessionId === sessionId ? target : null;
  const rootRef = useRef<HTMLDivElement>(null);
  const panelW = useElementWidth(rootRef);
  const body = useRef<DiffBodyHandle>(null);

  // ---- scope, turn, layout ----
  const [scope, setScopeState] = useState<ChangesScope>(() => ownTarget?.scope ?? (sessionId ? lastScope.get(sessionId) : undefined) ?? 'turn');
  const setScope = useCallback((s: ChangesScope) => { setScopeState(s); if (sessionId) lastScope.set(sessionId, s); }, [sessionId]);
  // Review opens the first view that has something to show: only a scope somebody asked for (the opener's, the last one used in this chat, a click on the bar) is kept as it is.
  const chose = useRef(ownTarget?.scope !== undefined || (sessionId ? lastScope.has(sessionId) : false));
  const [fellBack, setFellBack] = useState<string | null>(null);
  const pickScope = useCallback((s: ChangesScope) => { chose.current = true; setFellBack(null); setScope(s); }, [setScope]);
  const seenTarget = useRef(ownTarget);
  useEffect(() => {
    if (ownTarget && ownTarget !== seenTarget.current) { seenTarget.current = ownTarget; if (ownTarget.scope !== undefined) chose.current = true; setScope(ownTarget.scope ?? 'turn'); }
  }, [ownTarget, setScope]);
  // A different chat reads its own last scope.
  const scopeFor = useRef(sessionId);
  useEffect(() => {
    if (scopeFor.current === sessionId) return;
    scopeFor.current = sessionId;
    chose.current = sessionId ? lastScope.has(sessionId) : false;
    setFellBack(null);
    setScopeState((sessionId ? lastScope.get(sessionId) : undefined) ?? 'turn');
  }, [sessionId]);
  const [picked, setPicked] = useState<string | null>(null);
  const messageId = ownTarget?.messageId ?? picked ?? turns.at(-1)?.messageId ?? null;
  const [modeChoice, setModeChoice] = useState<'unified' | 'split' | null>(null);
  const splitOff = panelW !== null && panelW < REVIEW.unifiedBelow;
  const column = panelW !== null && panelW >= REVIEW.splitAt;
  const mode: 'unified' | 'split' = splitOff ? 'unified' : modeChoice ?? (column ? 'split' : 'unified');
  const [wrap, setWrapState] = useState(() => readPref(STORAGE.wrap(projectId), true));
  const setWrap = (): void => { setWrapState((w) => { writePref(STORAGE.wrap(projectId), !w); return !w; }); };
  const [ignoreWs, setIgnoreWs] = useState(false);
  const [showResolved, setShowResolved] = useState(false);

  // ---- data ----
  const [git, setGit] = useState<{ sessionId: string; repo: boolean; branch: string; ahead: number; dirty: number } | null>(null);
  const sync = useResync('changes-git');
  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    void client.call('git.status', { sessionId }).then((g) => { if (live) setGit({ sessionId, repo: g.repo, branch: g.branch, ahead: g.ahead, dirty: g.dirty }); }, () => undefined);
    return () => { live = false; };
  }, [client, sessionId, sync]);
  const [unavail, setUnavail] = useState<{ sessionId: string | null; reasons: Partial<Record<ChangesScope, string>> }>({ sessionId, reasons: {} });
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  useEffect(() => {
    const on = (): void => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  const shown = useViewShown();
  const noTurns = scope === 'turn' && turns.length === 0;
  const changes = useChanges({ sessionId: noTurns ? null : sessionId, scope, messageId, ignoreWhitespace: ignoreWs, running: working, visible: visible && shown, refreshToken: `${turns.length}:${working}` });
  const review = useReview(sessionId);
  const rel = useCallback((p: string) => projectRelative(root, p), [root]);
  const files = changes.data?.files ?? null;
  const parsed = useParsed(files, rel);
  const chatFiles = useMemo(() => new Set(changes.data?.chatFiles ?? []), [changes.data]);
  const reason = changes.data?.unavailable;
  useEffect(() => {
    if (reason !== undefined && changes.data) setUnavail((u) => (u.sessionId === sessionId ? { sessionId, reasons: { ...u.reasons, [scope]: reason } } : { sessionId, reasons: { [scope]: reason } }));
  }, [reason, changes.data, scope, sessionId]);

  // This turn has nothing to compare with (the CLI did not report its edits one by one, or the host cannot show it): open "Since last commit", which has the files, and say why.
  const listedOnCard = useMemo(() => messages.some((m) => m.parts.some((p) => p.type === 'files_changed' && p.files.length > 0)), [messages]);
  const notRepo = git !== null && git.sessionId === sessionId && !git.repo;
  useEffect(() => {
    if (chose.current || scope !== 'turn' || !sessionId || notRepo) return;
    if (!(noTurns && listedOnCard) && !(reason !== undefined && changes.data)) return;
    setScopeState('commit');
    setFellBack(sessionId);
  }, [scope, sessionId, notRepo, noTurns, listedOnCard, reason, changes.data]);
  // ticket 2002: nothing in this reply while the folder has uncommitted files must not read as nothing to commit: those files are shown.
  const dirty = git !== null && git.sessionId === sessionId ? git.dirty : 0;
  const nothingInReply = (noTurns && !listedOnCard) || (changes.status !== 'loading' && reason === undefined && files?.length === 0 && !listedOnCard);
  useEffect(() => {
    if (!chose.current && scope === 'turn' && sessionId && dirty > 0 && nothingInReply) setScopeState('commit');
  }, [scope, sessionId, dirty, nothingInReply]);

  // ---- per-view state: folds, reverts, refusals, pins ----
  const [collapsed, setCollapsedState] = useState<ReadonlySet<string>>(() => readFolds(sessionId) ?? EMPTY);
  const setCollapsed = useCallback((n: ReadonlySet<string>) => { setCollapsedState(n); writeFolds(sessionId, n); }, [sessionId]);
  const [folds, setFolds] = useState<ReadonlySet<string>>(EMPTY);
  const [showAll, setShowAll] = useState<ReadonlySet<string>>(EMPTY);
  const [showGenerated, setShowGenerated] = useState<ReadonlySet<string>>(EMPTY);
  const [reverted, setReverted] = useState<ReadonlyMap<string, RevertInfo>>(new Map());
  const [refused, setRefused] = useState<ReadonlyMap<string, true>>(new Map());
  const [confirming, setConfirming] = useState<string | null>(null);
  const [expandedPins, setExpandedPins] = useState<ReadonlySet<string>>(EMPTY);
  const [cursor, setCursor] = useState<string | null>(null);
  const [targetPath, setTargetPath] = useState<string | null>(null);
  // ticket 1247: in the stacked layout the list starts closed (each file shows once, as its header in the diff); the summary row opens it to jump.
  const [listOpen, setListOpen] = useState(false);
  const [outsideOpen, setOutsideOpen] = useState(false);
  const [viewportW, setViewportW] = useState<number>(VIEW.assumedWidth);
  // What belongs to one scope of one chat resets with it: a revert shown in This turn is not "reverted" in Whole chat.
  const viewKey = `${sessionId ?? ''}|${scope}|${messageId ?? ''}`;
  const keyRef = useRef(viewKey);
  useEffect(() => {
    if (keyRef.current === viewKey) return;
    keyRef.current = viewKey;
    setReverted(new Map()); setRefused(new Map()); setConfirming(null); setFolds(EMPTY); setShowAll(EMPTY); setShowGenerated(EMPTY); setCursor(null); setOutsideOpen(false); setCollapsedState(readFolds(sessionId) ?? EMPTY);
  }, [viewKey, sessionId]);
  // A large change opens with its files folded (once per view key).
  const largeFor = useRef('');
  useEffect(() => {
    if (!files || !parsed.done || largeFor.current === changes.key) return;
    largeFor.current = changes.key;
    if (readFolds(sessionId) !== null) return;
    const lines = files.reduce((n, f) => n + f.add + f.del, 0);
    if (files.length > REVIEW.largeFiles || lines > REVIEW.largeLines) setCollapsed(new Set(files.map((f) => rel(f.path))));
  }, [files, parsed.done, changes.key, rel, sessionId, setCollapsed]);

  // ticket 252: ⌥⌘E / ⇧⌥⌘E act here while focus is in the changes (the same fold-all keys as before).
  useFoldRegion('diff', { expand: () => setCollapsed(EMPTY), collapse: () => setCollapsed(new Set(parsed.models.map((m) => m.path))) });

  const toggle = (set: ReadonlySet<string>, fn: (s: Set<string>) => void, id: string): void => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); fn(n); };

  // ---- the diff rows ----
  const [charPx, setCharPx] = useState<number>(VIEW.charPx);
  // ticket 1247: a wrapped line breaks at any character (`break-all`), so its height is exactly ceil(chars / cols); one spare column keeps the estimate
  // from ever being one line short (a short estimate drew the next line on top of the wrapped one).
  const cols = Math.max(1, Math.floor((mode === 'split' ? viewportW / 2 - VIEW.pinSlot - VIEW.numberCh * charPx : viewportW - VIEW.numberPx - VIEW.pinSlot) / charPx) - VIEW.wrapSpareCh);
  const ordered = useMemo(() => [...review.comments].sort((a, b) => a.at - b.at), [review.comments]);
  const drafts = useMemo(() => ordered.filter((c) => c.state === 'draft'), [ordered]);
  const pinNo = useMemo(() => {
    const m = new Map<string, number>();
    let d = 0;
    const per = new Map<string, number>();
    for (const c of ordered) {
      if (c.state === 'draft') m.set(c.id, ++d);
      else { const k = c.messageId ?? ''; const n = (per.get(k) ?? 0) + 1; per.set(k, n); m.set(c.id, n); }
    }
    return m;
  }, [ordered]);
  const [draft, setDraftState] = useState<{ sessionId: string; target: DraftTarget } | null>(null);
  const draftTarget = draft && draft.sessionId === sessionId ? draft.target : null;
  const draftRef = useRef<{ sessionId: string; target: DraftTarget } | null>(null);
  draftRef.current = draft;
  const draftText = useRef('');
  const [draftLines, setDraftLines] = useState<number>(VIEW.draft.minLines);
  const revertedKeys = useMemo(() => {
    const s = new Set<string>();
    for (const [k, v] of reverted) { if (!v.file) s.add(k); }
    for (const m of parsed.models) if (reverted.has(m.path)) for (const h of m.hunks) s.add(revertKeyOf(m.path, h.hash));
    return s;
  }, [reverted, parsed.models]);
  const outsideModels = scope === 'commit' && chatFiles.size > 0 ? parsed.models.filter((m) => !chatFiles.has(m.path)) : [];
  const bodyModels = outsideModels.length > 0 && !outsideOpen ? parsed.models.filter((m) => chatFiles.has(m.path)) : parsed.models;
  const flat = useMemo(() => flatten(bodyModels, {
    mode, wrap, cols, collapsed, folds, showAll, showGenerated, accepted: review.isAccepted, reverted: revertedKeys,
    comments: review.comments, expandedPins, showResolved, draft: draftTarget, draftLines,
  }), [bodyModels, mode, wrap, cols, collapsed, folds, showAll, showGenerated, review.isAccepted, revertedKeys, review.comments, expandedPins, showResolved, draftTarget, draftLines]);
  const contentW = wrap || mode === 'split' ? viewportW : Math.max(viewportW, VIEW.numberPx + VIEW.pinSlot + (flat.maxChars + VIEW.numberCh) * charPx);

  // ---- line comments ----
  const collect = useCallback((path: string, side: 'old' | 'new', from: number, to: number): string[] => {
    const out: string[] = [];
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    for (const r of flat.rows) {
      if (r.t === 'line' && r.fm.path === path) {
        const a = lineAnchor(r.line);
        if (a && a.side === side && a.line >= lo && a.line <= hi) out.push(r.line.text);
      } else if (r.t === 'split' && r.fm.path === path) {
        const l = side === 'old' ? (r.left?.kind === 'del' ? r.left : null) : (r.right && r.right.kind !== 'del' ? r.right : null);
        const no = side === 'old' ? l?.oldNo : l?.newNo;
        if (l && no != null && no >= lo && no <= hi) out.push(l.text);
      }
    }
    return out;
  }, [flat.rows]);
  const startDraft = useCallback((path: string, side: 'old' | 'new', from: number, to: number) => {
    if (!sessionId) return;
    const lo = Math.min(from, to);
    const hi = Math.min(Math.max(from, to), lo + REVIEW.comments.maxRangeLines - 1);
    draftText.current = '';
    setDraftLines(VIEW.draft.minLines);
    setDraftState({ sessionId, target: { path, side, line: lo, endLine: hi, lineText: collect(path, side, lo, hi) } });
  }, [sessionId, collect]);
  const [drag, setDrag] = useState<{ path: string; side: 'old' | 'new'; from: number; to: number } | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const startRef = useRef(startDraft);
  startRef.current = startDraft;
  // The unsent text of an open comment box is saved as a draft when the chat changes or the view closes (spec: drafts are cleared only after they are saved).
  useEffect(() => () => {
    const d = draftRef.current;
    const text = draftText.current.trim();
    if (d && text && d.sessionId === sessionId) {
      void client.call('review.comment', { sessionId: d.sessionId, op: 'add', comment: { path: d.target.path, side: d.target.side, line: d.target.line, endLine: d.target.endLine, lineText: d.target.lineText, text } }).catch(() => undefined);
    }
  }, [client, sessionId]);
  useEffect(() => { setDraftState(null); draftText.current = ''; setExpandedPins(EMPTY); }, [sessionId]);

  // ---- accept ----
  const fail = (title: string, e: unknown): void => { toast({ title, description: e instanceof Error ? e.message : String(e), tone: 'error' }); };
  const nextUnaccepted = (after: Row): Row | undefined => {
    const i = flat.rows.indexOf(after);
    return flat.rows.slice(i + 1).find((r) => {
      if (r.t === 'hunk') return !r.accepted && !r.reverted;
      const one = r.t === 'file' ? onlyHunk(r.fm) : undefined;
      return r.t === 'file' && !!one && !review.isAccepted(r.fm.path, one.hash) && !reverted.has(r.fm.path) && !revertedKeys.has(revertKeyOf(r.fm.path, one.hash));
    });
  };
  const acceptHunk = (fm: FileModel, h: HunkModel): void => {
    const on = !review.isAccepted(fm.path, h.hash);
    const here = flat.rows.find((r) => (r.t === 'hunk' && r.fm === fm && r.hunk === h) || (r.t === 'file' && r.fm === fm && fm.hunks.length === 1));
    // Accept stages the change: the card and the commit sheet read the marks again at once (nothing is written to any file).
    review.accept(fm.path, h.hash, on, fm.hunks.map((x) => x.hash)).then(() => { if (sessionId) refreshShip(sessionId); }, (e: unknown) => fail("Couldn't accept", e));
    if (on && here) { const nx = nextUnaccepted(here); if (nx) { setCursor(nx.key); body.current?.scrollToKey(nx.key); } }
  };
  const acceptFile = (fm: FileModel): void => {
    const on = !review.fileAccepted(fm.path, fm.hunks.map((h) => h.hash));
    review.accept(fm.path, null, on).then(() => { if (sessionId) refreshShip(sessionId); }, (e: unknown) => fail("Couldn't accept", e));
  };

  // ---- revert ----
  const latestTurn = turns.at(-1)?.messageId ?? messages.at(-1)?.id ?? '';
  const turnId = scope === 'turn' ? messageId ?? latestTurn : latestTurn;
  const doRevert = async (fm: FileModel, hunk?: HunkModel): Promise<void> => {
    if (!sessionId) return;
    const key = hunk ? revertKeyOf(fm.path, hunk.hash) : fm.path;
    const hash = hunk ? fm.file.hunkHashes?.[hunk.index] : undefined;
    try {
      const res = await client.call('session.revert', {
        sessionId, messageId: turnId, path: fm.file.path,
        ...(hunk ? { hunk: hunk.index } : {}), ...(hash ? { hunkHash: hash } : {}), ...(scope === 'commit' ? { scope: 'commit' as const, ...(!hunk && fm.file.nowHash ? { nowHash: fm.file.nowHash } : {}) } : {}),
      });
      const info: RevertInfo = { undoToken: res.undoToken ?? null, file: !hunk };
      markReverted(sessionId, turnId, fm.path, true);
      setReverted((m) => new Map(m).set(key, info));
      setRefused((m) => { const n = new Map(m); n.delete(key); return n; });
      const name = fm.path.slice(fm.path.lastIndexOf('/') + 1);
      // The row now says "Reverted" with its own "Undo revert": one undo control for one action, so the toast only confirms.
      toast({ title: hunk ? C.revertToast(hunk.index + 1, name) : `Undid ${name}`, tone: 'success' });
    } catch (e) {
      if (isConflict(e)) setRefused((m) => new Map(m).set(key, true));
      else fail("Couldn't undo", e);
    }
  };
  const undo = async (key: string, info?: RevertInfo): Promise<void> => {
    const i = info ?? reverted.get(key);
    if (!sessionId || !i?.undoToken) return;
    try {
      await client.call('session.revertUndo', { sessionId, undoToken: i.undoToken });
      markReverted(sessionId, turnId, key.split('#')[0]!, false);
      setReverted((m) => { const n = new Map(m); n.delete(key); return n; });
      changes.reload();
    } catch (e) {
      // The host keeps the newest 20 undo copies per chat: a gone one is said plainly, not as a failure.
      if ((e as { code?: unknown } | null)?.code === RpcErrorCode.NotFound) { toast({ title: 'Undo no longer available', tone: 'warning' }); setReverted((m) => { const n = new Map(m); n.delete(key); return n; }); }
      else fail("Couldn't undo the undo", e);
    }
  };

  // ---- send ----
  const [sending, setSending] = useState(false);
  const send = async (delivery: 'queue' | 'now'): Promise<void> => {
    if (!sessionId || drafts.length === 0 || sending) return;
    setSending(true);
    try {
      const ids = drafts.map((d) => d.id);
      const r = await client.call('review.sendComments', { sessionId, ids, ...(delivery === 'now' ? { delivery: 'now' as const } : working ? { delivery: 'queue' as const } : {}) });
      review.markSent(ids, r.messageId);
    } catch (e) { fail("Couldn't send the comments", e); }
    finally { setSending(false); }
  };
  const [pendingSendBusy] = [sending];

  // ---- the body's context ----
  const pickable = scope === 'turn' && messageId ? promptBefore(messages, messageId) : null;
  const [pickedLine, setPickedLine] = useState<{ messageId: string; pick: PickedLine } | null>(null);
  const pickedLn = pickedLine && pickedLine.messageId === messageId ? pickedLine.pick : null;
  const readOnly = scope === 'chat';
  // ticket 1934: paths are relative to the chat's folder, which for a chat in its own copy is not the project's.
  const abs = (p: string): string => (p.startsWith('/') ? p : joinPath(changes.data?.folder ?? root, p));
  // ticket 1934: a turn's diff read from snapshots has no copies to revert from: no Revert that can only fail.
  const noRevert = scope === 'turn' && changes.data?.source === 'shadow';
  const actions = useActions();
  const ctx: BodyCtx = {
    scope, readOnly, noRevert, whitespaceHidden: ignoreWs, chatFiles, cursor, charPx, viewportW, contentW, mode, wrap,
    isFileAccepted: (fm) => review.fileAccepted(fm.path, fm.hunks.map((h) => h.hash)),
    reverted, refused, confirming,
    fileCommentCount: (path) => review.comments.filter((c) => c.path === path && c.state !== 'resolved').length,
    pinNumber: (c) => pinNo.get(c.id) ?? 1, expandedPins, picked: pickedLn, targetPath, dragRange: drag,
    act: {
      acceptHunk, acceptFile,
      revertHunk: (fm, h) => { if (!noRevert && !fm.file.found) void doRevert(fm, h); },
      revertFile: (fm) => { if (noRevert || (scope === 'turn' && fm.file.found)) return; if (scope === 'commit' && fm.status === 'added') setConfirming(fm.path); else void doRevert(fm); },
      confirmRevertFile: (fm) => { setConfirming(null); void doRevert(fm); },
      cancelConfirm: () => setConfirming(null),
      undoRevert: (k) => void undo(k),
      showInCommit: () => setScope('commit'),
      toggleFile: (p) => toggle(collapsed, setCollapsed, p),
      toggleFold: (id) => toggle(folds, setFolds, id),
      showAll: (p) => toggle(showAll, setShowAll, p),
      showGenerated: (p) => toggle(showGenerated, setShowGenerated, p),
      openEditor: (p) => editor.open(abs(p)),
      askAbout: (fm, hunk) => {
        actions.mentionInComposer(hunk ? PANES_ASK.hunk(fm.path, hunk.index + 1, fm.hunks.length, hunk.header) : PANES_ASK.file(fm.path));
      },
      setCursor,
      pickLine: (p) => { if (pickable && messageId) setPickedLine({ messageId, pick: p }); },
      comment: (t) => startDraft(t.path, t.side, t.line, t.line),
      startDrag: (t) => {
        setDrag({ path: t.path, side: t.side, from: t.line, to: t.line });
        document.addEventListener('pointerup', () => {
          const d = dragRef.current;
          setDrag(null);
          if (d) startRef.current(d.path, d.side, d.from, d.to);
        }, { once: true });
      },
      extendDrag: (t) => setDrag((d) => (d && d.path === t.path && d.side === t.side ? { ...d, to: t.line } : d)),
      togglePin: (id) => toggle(expandedPins, setExpandedPins, id),
      commentOp: (op, id) => void review.commentOp(op, id).catch((e: unknown) => fail("Couldn't change the comment", e)),
      addDraft: (t, text) => {
        void review.addComment({ path: t.path, side: t.side, line: t.line, endLine: t.endLine, lineText: t.lineText, text } as Omit<ReviewComment, 'id' | 'state' | 'at'>)
          .then(() => { setDraftState(null); draftText.current = ''; }, (e: unknown) => fail("Couldn't save the comment", e));
      },
      cancelDraft: () => { setDraftState(null); draftText.current = ''; },
      draftText: (t) => { draftText.current = t; },
      draftLines: (n) => setDraftLines((cur) => (Math.min(VIEW.draft.maxLines, Math.max(VIEW.draft.minLines, n)) === cur ? cur : Math.min(VIEW.draft.maxLines, Math.max(VIEW.draft.minLines, n)))),
    },
  };

  // ---- go to a file or line named by the opener ----
  const wantedPath = ownTarget && ownTarget.messageId === undefined ? ownTarget.path ?? null : ownTarget && ownTarget.messageId === messageId ? ownTarget.path ?? null : null;
  const wantKey = wantedPath ? `${ownTarget?.path}|${ownTarget?.line ?? ''}|${changes.key}` : null;
  const wentTo = useRef<string | null>(null);
  useEffect(() => {
    if (!wantKey || !wantedPath || !parsed.done || wentTo.current === wantKey) return;
    wentTo.current = wantKey;
    setTargetPath(wantedPath);
    body.current?.scrollToFile(wantedPath);
    const line = ownTarget?.line;
    if (line) {
      const hit = flat.rows.find((r) => r.t === 'line' && r.fm.path === wantedPath && r.line.newNo === line);
      if (hit) { setCursor(hit.key); body.current?.scrollToKey(hit.key); }
    }
  }, [wantKey, wantedPath, parsed.done, flat.rows, ownTarget?.line]);

  // ---- chrome ----
  const cardList = useMemo(() => {
    const out: { path: string; add: number; del: number }[] = [];
    const seen = new Set<string>();
    const take = (m: (typeof messages)[number] | undefined): void => {
      if (!m) return;
      for (const p of m.parts) if (p.type === 'files_changed') for (const f of p.files) {
        const path = projectRelative(root, f.path);
        if (seen.has(path)) continue;
        seen.add(path);
        out.push({ path, add: f.add, del: f.del });
      }
    };
    if (scope === 'turn' && messageId) take(messages.find((m) => m.id === messageId));
    else for (const m of messages) take(m);
    return out;
  }, [messages, root, scope, messageId]);
  const disabled: Partial<Record<ChangesScope, string>> = {};
  // A chat that already lists files is not "not a git repository" as its whole story: every scope shows that list.
  if (git && git.sessionId === sessionId && !git.repo && !listedOnCard) disabled.commit = C.scopeDisabled.notGit;
  if (unavail.sessionId === sessionId) for (const s of ['commit', 'chat', 'turn'] as const) { const r = unavail.reasons[s]; if (r && s !== scope) disabled[s] = r; }
  const turnChoices: TurnChoice[] = turns.map((t, i) => ({ messageId: t.messageId, label: C.scopeTurnPick(i + 1, t.files), checked: t.messageId === messageId }));
  const turnIndex = turns.findIndex((t) => t.messageId === messageId);
  const turnLabel = turnIndex === turns.length - 1 || turnIndex < 0 ? C.scopeLatestTurn : `Turn ${turnIndex + 1}`;
  const resolvedCount = review.comments.filter((c) => c.state === 'resolved').length;
  const currentFile = parsed.models[0]?.path ?? null;
  const popOut = usePanelPopOut((s) => s.byTab.diff);
  // ticket 2034: how far ahead is a row of the More menu, not a word in the toolbar.
  const ahead = git && git.sessionId === sessionId ? git.ahead : 0;
  const menu: MenuEntry[] = [
    ...(ahead > 0 ? [{ kind: 'item' as const, id: 'ahead', label: SHIP_UI.ahead(ahead), disabled: true, onSelect: () => undefined }] : []),
    { kind: 'item', id: 'fold-generated', label: C.foldGenerated, onSelect: () => setShowGenerated(EMPTY) },
    { kind: 'item', id: 'collapse', label: collapsed.size > 0 ? 'Expand all' : C.collapseAll, onSelect: () => setCollapsed(collapsed.size > 0 ? EMPTY : new Set(parsed.models.map((m) => m.path))) },
    { kind: 'item', id: 'editor', label: C.openInEditor, disabled: !currentFile, onSelect: () => { if (currentFile) editor.open(abs(currentFile)); } },
    ...(resolvedCount > 0 ? [{ kind: 'item' as const, id: 'resolved', label: C.showResolved(resolvedCount), checked: showResolved, onSelect: () => setShowResolved((v) => !v) }] : []),
    { kind: 'separator', id: 'sep-panel' },
    { kind: 'item', id: 'pop-out', label: ACTION_COPY.popOut, description: PANEL_MENU.popOutWhat.diff, disabled: !popOut, onSelect: () => popOut?.() },
    { kind: 'item', id: 'close-panel', label: PANEL_MENU.close, keys: keysFor('panel.toggle'), onSelect: () => actions.closePanel() },
  ];
  const state = !sessionId || noTurns ? 'empty' : changes.status === 'error' ? 'error' : reason ? 'unavailable' : changes.status === 'loading' ? 'loading' : files && files.length === 0 ? 'empty' : 'ready';
  // Stacked, with several files: the list to jump from. Wide shows it as a column.
  if (state === 'ready' && parsed.models.length > 1 && !column) menu.unshift({ kind: 'item', id: 'file-list', label: C.fileList, checked: listOpen, onSelect: () => setListOpen((o) => !o) });
  // One story with the turn-end card: when this scope has no diff and the card lists files, show those files and one reason. Never "No changes" beside that card.
  const showCardStory = cardList.length > 0 && (state === 'empty' || state === 'unavailable');

  const emptyFor = (): ReactElement => {
    if (noTurns && sessionId && listedOnCard) return <EmptyState variant="page" icon={FileDiff} title={C.turnNotSaved} description={C.turnNotSavedWhy} action={<Button size="sm" variant="secondary" data-testid="turn-not-saved-commit" onClick={() => setScope('commit')}>{C.scope.commit}</Button>} />;
    // ticket 1247 r2: every empty view offers one way on: the folder's uncommitted work (when it is a git repository).
    const toCommit = git?.repo && scope !== 'commit' ? { action: <Button size="sm" variant="secondary" data-testid="empty-show-commit" onClick={() => pickScope('commit')}>{C.scope.commit}</Button> } : {};
    const left = dirty > 0 ? C.notCommitted(dirty) : undefined;
    if (noTurns || !sessionId) return <EmptyState variant="page" icon={FileDiff} title={C.emptyChat} description={left ?? 'Files the agent edits show here, turn by turn.'} {...toCommit} />;
    if (scope === 'commit') {
      const sub = git && git.ahead > 0 ? C.commitsNotPushed(git.ahead) : git?.branch ? C.upToDate(git.branch) : undefined;
      return <EmptyState variant="page" icon={FileDiff} title={C.nothingToCommit} {...(sub ? { description: sub } : {})} />;
    }
    if (scope === 'chat') return <EmptyState variant="page" icon={FileDiff} title={listedOnCard ? CHANGED_FILES.diffGone : C.emptyChat} {...toCommit} />;
    return <EmptyState variant="page" icon={FileDiff} title={C.emptyTurn} description={left ?? 'The agent read files or ran commands, but did not edit any.'} {...toCommit} />;
  };

  const showFiles = state === 'ready';
  const listModels = outsideModels.length > 0 ? parsed.models.filter((m) => chatFiles.has(m.path)) : parsed.models;
  const fileCount = listModels.length || files?.length || 0;
  // The header's lines are those of the files it counts.
  const counted = listModels.length > 0 ? listModels : parsed.models;
  const add = counted.reduce((n, m) => n + m.file.add, 0);
  const del = counted.reduce((n, m) => n + m.file.del, 0);
  // ticket 1247: one file needs no list (its header in the diff already names it with its counts); the stacked list opens from the summary.
  const single = parsed.models.length <= 1;
  const listShown = showFiles && (column ? !single || outsideModels.length > 0 : listOpen && !single);
  const summary = showFiles && column ? (
    <p data-testid="file-list-toggle" className="flex h-control shrink-0 items-center gap-2 border-b border-border px-3 type-meta"><span className="text-foreground">{plural(fileCount, 'file')} changed</span><Counts add={add} del={del} /></p>
  ) : null;
  const list = listShown ? (
    <div data-testid="file-list-wrap" className={cn('flex min-h-0 shrink-0 flex-col', column ? 'w-(--changes-column) border-r border-border' : 'border-b border-border')}
      style={column ? ({ '--changes-column': `${VIEW.column}px` } as CSSProperties) : undefined}>
      {summary}
      <div className={column ? 'flex min-h-0 flex-1 flex-col' : 'flex flex-col'} style={column ? undefined : { height: (parsed.models.length || 1) * VIEW.listRow, maxHeight: `${VIEW.listMaxPercent}vh` }}>
        <FileList models={listModels}
          outside={outsideModels}
          outsideOpen={outsideOpen} onOutsideOpen={setOutsideOpen}
          current={targetPath} onPick={(p) => { setTargetPath(p); body.current?.scrollToFile(p); }}
          isAccepted={ctx.isFileAccepted} revertedFiles={new Set([...reverted].filter(([, v]) => v.file).map(([k]) => k))} comments={ctx.fileCommentCount}
          canRevert={!readOnly && !noRevert} onRevert={(fm) => ctx.act.revertFile(fm)} className="flex-1" />
      </div>
    </div>
  ) : null;

  return (
    <div ref={rootRef} data-testid="changes-view" data-state={state} data-scope={scope} data-layout={column ? 'column' : 'stacked'} data-mode={mode} data-fold-region="diff" className="flex min-h-0 flex-1 flex-col">
      {/* ticket 2034: one row: what is compared, the view's controls, and the one ship action. */}
      <div data-testid="scope-bar" className="shrink-0">
        {sessionId ? (
          <ShipBar sessionId={sessionId}
            start={<ScopeChip scope={scope} onScope={pickScope} disabled={disabled} turns={turnChoices} turnLabel={turnLabel} onTurn={(id) => setPicked(id)} />}
            end={<ViewTools mode={mode} splitOff={splitOff} onMode={setModeChoice} wrap={wrap} onWrap={setWrap} whitespaceHidden={ignoreWs} onWhitespace={() => setIgnoreWs((v) => !v)} menu={menu} />} />
        ) : null}
      </div>
      {working && scope === 'turn' && state !== 'empty' ? <p data-testid="turn-running" className="shrink-0 border-b border-border px-3 py-1 type-meta text-muted-foreground">{C.turnRunning}</p> : null}
      {fellBack === sessionId && scope === 'commit' ? <p data-testid="scope-fallback-note" className="shrink-0 border-b border-border px-3 py-1 type-meta text-muted-foreground">{C.turnFellBack}</p> : null}
      {noRevert && state === 'ready' && turns.some((t) => t.messageId === messageId) ? <p data-testid="revert-by-discard" className="shrink-0 border-b border-border px-3 py-1 type-meta text-muted-foreground">{C.revertByDiscard}</p> : null}
      {state === 'loading' ? (
        <div className="p-3"><SkeletonList rows={4} rowClassName="h-control" label="Loading diff" /></div>
      ) : state === 'error' ? (
        <EmptyState variant="page" tone="error" icon={FileDiff} title="Diff didn't load" description={/^Unknown diff\b/.test(changes.error ?? '') ? CHANGED_FILES.diffGone : changes.error ?? undefined}
          action={<Button size="sm" variant="secondary" onClick={changes.reload}>Retry</Button>} />
      ) : showCardStory ? (
        <div data-testid="changes-card-files" className="flex min-h-0 flex-1 flex-col gap-2 px-3 py-4">
          <p data-testid="changes-card-reason" className="type-meta text-muted-foreground">{reason && reason !== C.scopeDisabled.notGit ? reason : CHANGED_FILES.diffGone}</p>
          <ul className="flex flex-col">
            {cardList.map((f) => (
              <li key={f.path} data-testid="changes-card-file" className="flex h-7 items-center gap-2 type-code">
                <span className="min-w-0 flex-1 truncate text-foreground">{f.path}</span>
                <Counts add={f.add} del={f.del} />
              </li>
            ))}
          </ul>
        </div>
      ) : state === 'unavailable' ? (
        <EmptyState variant="page" icon={FileDiff} title={reason ?? ''} />
      ) : state === 'empty' && working ? (
        <div data-testid="turn-live" className="flex min-h-0 flex-1 flex-col gap-2 px-3 py-4">
          <p className="text-sm text-foreground">{C.turnLive}</p>
        </div>
      ) : state === 'empty' ? emptyFor() : (
        <div className={cn('flex min-h-0 flex-1', column ? 'flex-row' : 'flex-col')}>
          {list}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <BodyContext.Provider value={ctx}>
              <DiffBody flat={flat} ctx={ctx} setViewport={setViewportW} setCharWidth={setCharPx} handle={body} dim={changes.refreshing} label="Changes" canSend={drafts.length > 0} onSend={() => void send('queue')} />
            </BodyContext.Provider>
          </div>
        </div>
      )}
      <PendingComments drafts={drafts} busy={pendingSendBusy} onDiscard={() => void review.drop(drafts.map((d) => d.id)).catch((e: unknown) => fail("Couldn't discard", e))} onSend={(d) => void send(d)} />
      {pickedLn && sessionId && pickable ? <LineWhyBar sessionId={sessionId} promptId={pickable} picked={pickedLn} onClose={() => setPickedLine(null)} /> : null}
    </div>
  );
}
