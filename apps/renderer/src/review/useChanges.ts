import { useShipUi } from '../ship/shipStore';
import { withTimeout } from '../lib/withTimeout';
import { PANES } from '#config';
import { REVIEW } from '@idx/protocol/config-review';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangesScope, FileDiff, ReviewComment, ReviewGetResult, ReviewMark, SessionChangesResult } from '../host/rpc';
import { errorMessage } from '../lib/useAsync';
import { parsePatchSteps } from '../panel/diff';
import { useClient } from '../store/context';
import { VIEW } from './config';
import { buildModel, type FileModel } from './flatten';
import { useCatchUp } from '../store/resync';

// ---- the files of one scope --------------------------------------------------------------------------------------------------------

export interface ChangesState {
  /** What was asked for; `data` is shown only when it answers this exact key (never another scope's content). */
  key: string;
  status: 'loading' | 'ready' | 'error';
  data: SessionChangesResult | null;
  error: string | null;
  /** True while a refresh of the same key is in flight: the old diff stays, dimmed. */
  refreshing: boolean;
  reload: () => void;
}

export interface ChangesQuery { sessionId: string | null; scope: ChangesScope; messageId: string | null; ignoreWhitespace: boolean; running: boolean; visible: boolean; refreshToken?: unknown }
const keyOf = (q: ChangesQuery): string => `${q.sessionId ?? ''}|${q.scope}|${q.scope === 'turn' ? q.messageId ?? '' : ''}`;

/**
 * `session.changes` for one scope. A different session, scope or turn clears the content (a skeleton, never another scope's diff); the
 * same key refreshing (whitespace toggle, a running turn) keeps the old diff dimmed until the new one lands. While the turn runs it
 * refreshes at most every `REVIEW.refreshMs`, and only while the view is visible.
 */
export function useChanges(q: ChangesQuery): ChangesState {
  const client = useClient();
  const key = keyOf(q);
  const [state, setState] = useState<{ key: string; data: SessionChangesResult | null; error: string | null; busy: boolean }>({ key, data: null, error: null, busy: true });
  const seq = useRef(0);
  const inFlight = useRef(false);
  const qRef = useRef(q);
  qRef.current = q;
  const load = useCallback(() => {
    const cur = qRef.current;
    if (!cur.sessionId) return;
    const mine = ++seq.current;
    const k = keyOf(cur);
    inFlight.current = true;
    setState((s) => ({ key: k, data: s.key === k ? s.data : null, error: null, busy: true }));
    withTimeout(client.call('session.changes', {
      sessionId: cur.sessionId, scope: cur.scope,
      ...(cur.scope === 'turn' && cur.messageId ? { messageId: cur.messageId } : {}),
      ...(cur.ignoreWhitespace ? { ignoreWhitespace: true } : {}),
    }), PANES.loadTimeoutMs, PANES.copy.tooSlow).then(
      (data) => { if (seq.current === mine) { inFlight.current = false; setState({ key: k, data, error: null, busy: false }); } },
      (e: unknown) => { if (seq.current === mine) { inFlight.current = false; setState({ key: k, data: null, error: errorMessage(e), busy: false }); } },
    );
  }, [client]);
  useEffect(() => { load(); }, [load, key, q.ignoreWhitespace, q.refreshToken]);
  useCatchUp('chat-changes', load);
  useEffect(() => {
    if (!q.running || !q.visible) return;
    // A read slower than the tick is left to land: a new one would throw its answer away, so a slow diff never showed.
    const id = window.setInterval(() => { if (!inFlight.current) load(); }, REVIEW.refreshMs);
    return () => window.clearInterval(id);
  }, [q.running, q.visible, load]);
  const mine = state.key === key;
  const data = mine ? state.data : null;
  const error = mine ? state.error : null;
  return { key, data, error, status: error ? 'error' : data ? 'ready' : 'loading', refreshing: mine && state.busy && data !== null, reload: load };
}

// ---- patches parsed in slices, off the input path ----------------------------------------------------------------------------------

const sameList = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean => {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let n = 0; n < a.length; n++) if (a[n] !== b[n]) return false;
  return true;
};
/** A cached model is only the same file when the fields `buildModel` reads did not change. A new `hunkHashes` list must not keep the cheap hash. */
const sameParsed = (hit: FileModel, f: FileDiff): boolean => hit.file.patch === f.patch && hit.file.kind === f.kind && hit.file.status === f.status
  && hit.file.add === f.add && hit.file.del === f.del && hit.file.oldPath === f.oldPath && hit.file.generated === f.generated
  && sameList(hit.file.hunkHashes, f.hunkHashes);

const idle = (fn: () => void): (() => void) => {
  const w = window as unknown as { requestIdleCallback?: (cb: () => void) => number; cancelIdleCallback?: (h: number) => void };
  if (w.requestIdleCallback) { const h = w.requestIdleCallback(fn); return () => w.cancelIdleCallback?.(h); }
  const h = window.setTimeout(fn, 0);
  return () => window.clearTimeout(h);
};

/**
 * The files parsed into models. Work is cut into slices of `VIEW.parseChunkLines` lines and the thread is handed back between slices
 * (`requestIdleCallback`), so a 5,000-line diff paints its first files at once and never blocks a keystroke. A file whose patch did not
 * change keeps its model (a refresh re-lays only what changed).
 */
export function useParsed(files: readonly FileDiff[] | null, rel: (path: string) => string): { models: FileModel[]; done: boolean } {
  const cache = useRef(new Map<string, FileModel>());
  const [out, setOut] = useState<{ src: readonly FileDiff[] | null; models: FileModel[]; done: boolean }>({ src: null, models: [], done: false });
  useEffect(() => {
    if (!files) { setOut({ src: null, models: [], done: false }); return; }
    const next = new Map<string, FileModel>();
    const models: FileModel[] = [];
    let i = 0;
    let gen: Generator<void, ReturnType<typeof Array.prototype.concat>> | null = null;
    let genFile: FileDiff | null = null;
    let cancelled = false;
    let cancel: () => void = () => undefined;
    const publish = (done: boolean): void => { setOut({ src: files, models: [...models], done }); if (done) cache.current = next; };
    const step = (): void => {
      if (cancelled) return;
      let spent = 0;
      while (i < files.length && spent < VIEW.parseChunkLines) {
        const f = files[i]!;
        const path = rel(f.path);
        const hit = cache.current.get(path);
        if (hit && sameParsed(hit, f)) { models.push(hit); next.set(path, hit); i++; continue; }
        if (!gen || genFile !== f) { gen = parsePatchSteps(f.patch, VIEW.parseChunkLines) as never; genFile = f; }
        const r = gen!.next();
        spent += VIEW.parseChunkLines / 2;
        if (r.done) {
          const m = buildModel(f, path, r.value as never);
          models.push(m); next.set(path, m); i++; gen = null; genFile = null;
          spent += f.add + f.del;
        }
      }
      if (i >= files.length) { publish(true); return; }
      publish(false);
      cancel = idle(step);
    };
    step();
    return () => { cancelled = true; cancel(); };
  }, [files, rel]);
  return { models: out.src === files ? out.models : [], done: files !== null && out.src === files && out.done };
}

// ---- the owner's review of this chat: marks, comments, note ------------------------------------------------------------------------

export interface ReviewState {
  loaded: boolean;
  accepted: ReviewMark[];
  comments: ReviewComment[];
  note: string | null;
  isAccepted: (path: string, hash: string) => boolean;
  fileAccepted: (path: string, hashes: readonly string[]) => boolean;
  accept: (path: string, hash: string | null, on: boolean, allHashes?: readonly string[]) => Promise<void>;
  addComment: (c: Omit<ReviewComment, 'id' | 'state' | 'at'>) => Promise<ReviewComment | null>;
  commentOp: (op: 'delete' | 'resolve' | 'reopen', id: string) => Promise<void>;
  drop: (ids: readonly string[]) => Promise<void>;
  markSent: (ids: readonly string[], messageId: string) => void;
  reload: () => void;
}

/** `review.get` for the chat, with the marks and comments changed in place (host calls follow; a failed call puts the old state back, then reloads so a step that already landed is not left undone). */
export function useReview(sessionId: string | null): ReviewState {
  const client = useClient();
  const [st, setSt] = useState<{ sessionId: string | null; r: Pick<ReviewGetResult, 'accepted' | 'comments' | 'note'> }>({ sessionId, r: { accepted: [], comments: [], note: null } });
  const [loaded, setLoaded] = useState<string | null>(null);
  const sid = useRef(sessionId);
  sid.current = sessionId;
  const load = useCallback(() => {
    if (!sessionId) return;
    void client.call('review.get', { sessionId }).then((r) => {
      if (sid.current === sessionId) { setSt({ sessionId, r: { accepted: r.accepted, comments: r.comments, note: r.note } }); setLoaded(sessionId); }
    }, () => { if (sid.current === sessionId) setLoaded(sessionId); });
  }, [client, sessionId]);
  // Read again when the ship state moves (a combined send of comments and failing checks marks the drafts sent on the host).
  const shipNonce = useShipUi(sessionId ?? '').nonce;
  useEffect(() => { load(); }, [load, shipNonce]);
  useCatchUp('review-marks', load);
  const mine = st.sessionId === sessionId ? st.r : { accepted: [], comments: [], note: null };
  const patch = useCallback((fn: (r: typeof mine) => typeof mine) => setSt((s) => (s.sessionId === sid.current ? { ...s, r: fn(s.r) } : s)), []);
  const accepted = mine.accepted;
  const isAccepted = useCallback((path: string, hash: string) => accepted.some((m) => m.path === path && (m.hunkHash === undefined || m.hunkHash === hash)), [accepted]);
  const fileAccepted = useCallback((path: string, hashes: readonly string[]) => accepted.some((m) => m.path === path && m.hunkHash === undefined)
    || (hashes.length > 0 && hashes.every((h) => accepted.some((m) => m.path === path && m.hunkHash === h))), [accepted]);
  const accept = useCallback(async (path: string, hash: string | null, on: boolean, allHashes: readonly string[] = []) => {
    const id = sid.current;
    if (!id) return;
    const before = accepted;
    const hasFileMark = before.some((m) => m.path === path && m.hunkHash === undefined);
    try {
      if (hash === null) {
        patch((r) => ({ ...r, accepted: [...r.accepted.filter((m) => m.path !== path), ...(on ? [{ path }] : [])] }));
        await client.call('review.accept', { sessionId: id, path, on });
      } else if (on) {
        patch((r) => ({ ...r, accepted: [...r.accepted, { path, hunkHash: hash }] }));
        await client.call('review.accept', { sessionId: id, path, hunkHash: hash, on: true });
      } else if (hasFileMark) {
        // One hunk of a file accepted as a whole: the file mark goes, the other hunks keep their own marks.
        const others = allHashes.filter((h) => h !== hash);
        patch((r) => ({ ...r, accepted: [...r.accepted.filter((m) => m.path !== path), ...others.map((h) => ({ path, hunkHash: h }))] }));
        await client.call('review.accept', { sessionId: id, path, on: false });
        for (const h of others) await client.call('review.accept', { sessionId: id, path, hunkHash: h, on: true });
      } else {
        patch((r) => ({ ...r, accepted: r.accepted.filter((m) => !(m.path === path && m.hunkHash === hash)) }));
        await client.call('review.accept', { sessionId: id, path, hunkHash: hash, on: false });
      }
    } catch (e) {
      patch((r) => ({ ...r, accepted: before }));
      load(); // the host may have kept an earlier step of this call; the snapshot alone would hide that
      throw e;
    }
  }, [accepted, client, patch]);
  const addComment = useCallback(async (c: Omit<ReviewComment, 'id' | 'state' | 'at'>) => {
    const id = sid.current;
    if (!id) return null;
    const saved = await client.call('review.comment', { sessionId: id, op: 'add', comment: { path: c.path, side: c.side, line: c.line, endLine: c.endLine, lineText: c.lineText, text: c.text } });
    patch((r) => ({ ...r, comments: [...r.comments.filter((x) => x.id !== saved.id), saved] }));
    return saved;
  }, [client, patch]);
  const commentOp = useCallback(async (op: 'delete' | 'resolve' | 'reopen', cid: string) => {
    const id = sid.current;
    if (!id) return;
    const saved = await client.call('review.comment', { sessionId: id, op, comment: { id: cid } });
    patch((r) => ({ ...r, comments: op === 'delete' ? r.comments.filter((x) => x.id !== cid) : r.comments.map((x) => (x.id === cid ? saved : x)) }));
  }, [client, patch]);
  const drop = useCallback(async (ids: readonly string[]) => {
    for (const cid of ids) await commentOp('delete', cid);
  }, [commentOp]);
  const markSent = useCallback((ids: readonly string[], messageId: string) => {
    const set = new Set(ids);
    patch((r) => ({ ...r, comments: r.comments.map((x) => (set.has(x.id) ? { ...x, state: 'sent' as const, messageId } : x)) }));
  }, [patch]);
  return useMemo(() => ({ loaded: loaded === sessionId, accepted, comments: mine.comments, note: mine.note, isAccepted, fileAccepted, accept, addComment, commentOp, drop, markSent, reload: load }),
    [loaded, sessionId, accepted, mine.comments, mine.note, isAccepted, fileAccepted, accept, addComment, commentOp, drop, markSent, load]);
}
