import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { FileDiff, ReviewComment, SessionChangesResult } from '../host/rpc';
import type { FakeHost } from './fakeHost';
import { createFakeHost } from './fakeHost';
import { makeMessage, makeProject, makeSession } from './fixtures';

/** A one-hunk patch: `-old` / `+new` with one line of context either side. */
export const smallPatch = '@@ -1,3 +1,3 @@\n ctx\n-old\n+new\n tail\n';
export const twoHunks = '@@ -1,3 +1,3 @@\n ctx\n-old\n+new\n tail\n@@ -20,3 +20,3 @@\n c2\n-a\n+b\n c3\n';

export const file = (path: string, o: Partial<FileDiff> = {}): FileDiff => ({ path, patch: smallPatch, add: 1, del: 1, hunkHashes: ['h1'], ...o });

/** A patch of `n` added lines in one hunk (a big file or a long diff). */
export const bigPatch = (n: number): string => `@@ -0,0 +1,${n} @@\n${Array.from({ length: n }, (_, i) => `+line ${i + 1} of the new file`).join('\n')}\n`;

export const result = (files: FileDiff[], o: Partial<SessionChangesResult> = {}): SessionChangesResult => ({
  source: 'turn', files, base: { label: 'Before turn 1', at: null, sha: null }, chatFiles: files.map((f) => f.path), truncated: false, ...o,
});

/** Store state: project p1 at /work/idx, chat s1 with one changed turn a1 (and optionally a second chat s2). */
export const reviewState = (o: { two?: boolean; working?: boolean } = {}) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: o.working ? 'working' as const : 'idle' as const }), ...(o.two ? { s2: makeSession({ id: 's2', projectId: 'p1' }) } : {}) },
  messages: {
    s1: [makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [{ type: 'files_changed', files: [{ path: 'src/sort.py', add: 1, del: 1 }], diff: true }] })],
    ...(o.two ? { s2: [makeMessage({ id: 'b1', sessionId: 's2', role: 'assistant', parts: [{ type: 'files_changed', files: [{ path: 'other.py', add: 1, del: 1 }], diff: true }] })] } : {}),
  },
});

export const conflict = (message = 'changed since this turn'): RpcError => new RpcError(RpcErrorCode.Conflict, message);

/**
 * A fake host that keeps the review state in memory and "files" on a fake disk, so a revert and its undo can be asserted on bytes:
 * `session.revert` writes the old text and keeps what it replaced; `session.revertUndo` puts it back only while the file still equals
 * what the revert wrote (else Conflict), as the real host does. Comments and accept marks are stored per chat.
 */
export function reviewHost(opts: { files?: FileDiff[]; byScope?: Partial<Record<'turn' | 'commit' | 'chat', SessionChangesResult>>; disk?: Record<string, string>; overrides?: Parameters<typeof createFakeHost>[0] } = {}): FakeHost & { disk: Record<string, string>; comments: Map<string, ReviewComment[]>; marks: { path: string; hunkHash?: string }[] } {
  const disk: Record<string, string> = { 'src/sort.py': 'new', ...opts.disk };
  const undo = new Map<string, { path: string; before: string; wrote: string }>();
  const comments = new Map<string, ReviewComment[]>();
  const marks: { path: string; hunkHash?: string }[] = [];
  let n = 0;
  const host = createFakeHost({
    'session.changes': (p) => opts.byScope?.[p.scope] ?? result(opts.files ?? [file('src/sort.py')]),
    'git.status': () => ({ repo: true, branch: 'idx/abc123', copy: true, protected: false, defaultBranch: 'main', upstream: null, ahead: 0, behind: 0, dirty: 1, lastCommit: null }),
    'review.get': (p) => ({ accepted: [...marks], comments: comments.get(p.sessionId) ?? [], note: null, fixSends: 0, shipHold: false }),
    'review.accept': (p) => {
      const i = marks.findIndex((m) => m.path === p.path && m.hunkHash === p.hunkHash);
      if (p.on && i < 0) marks.push({ path: p.path, ...(p.hunkHash ? { hunkHash: p.hunkHash } : {}) });
      if (!p.on) { if (p.hunkHash === undefined) { for (let k = marks.length - 1; k >= 0; k--) if (marks[k]!.path === p.path) marks.splice(k, 1); } else if (i >= 0) marks.splice(i, 1); }
      return {};
    },
    'review.comment': (p) => {
      const list = comments.get(p.sessionId) ?? [];
      comments.set(p.sessionId, list);
      if (p.op === 'add') {
        const c: ReviewComment = { id: `c${++n}`, path: p.comment.path, side: p.comment.side, line: p.comment.line, endLine: p.comment.endLine, lineText: p.comment.lineText, text: p.comment.text, state: 'draft', at: 1_760_000_000_000 + n };
        list.push(c);
        return c;
      }
      const c = list.find((x) => x.id === p.comment.id)!;
      if (p.op === 'delete') list.splice(list.indexOf(c), 1);
      else if (p.op === 'resolve') c.state = 'resolved';
      else if (p.op === 'reopen') c.state = 'draft';
      return { ...c };
    },
    'review.sendComments': (p) => {
      for (const list of comments.values()) for (const c of list) if (p.ids.includes(c.id)) { c.state = 'sent'; c.messageId = 'sent1'; }
      return { messageId: 'sent1' };
    },
    'session.revert': (p) => {
      const wrote = 'old';
      const before = disk[p.path] ?? '';
      disk[p.path] = wrote;
      const token = `u${++n}`;
      undo.set(token, { path: p.path, before, wrote });
      return { path: p.path, reverted: p.hunk === undefined ? 'file' as const : 'hunk' as const, undoToken: token };
    },
    'session.revertUndo': (p) => {
      const u = undo.get(p.undoToken);
      if (!u) throw conflict('Nothing to undo');
      if (disk[u.path] !== u.wrote) throw conflict('The file changed since the revert');
      disk[u.path] = u.before;
      undo.delete(p.undoToken);
      return { path: u.path };
    },
    ...opts.overrides,
  });
  return Object.assign(host, { disk, comments, marks });
}
