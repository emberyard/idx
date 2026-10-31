import { describe, expect, it } from 'vitest';
import { DAY_MS } from '@idx/protocol/config';
import { ChatRecap, ChatSuggestion } from '@idx/protocol/schemas';
import { openDatabase, type Db } from '../src/db/database.js';
import { ChatSearchIndex } from '../src/search/chat-search-index.js';
import { branchTokens, ChatRecapReader, matchWords, ticketKeys } from '../src/recap/chat-recap.js';

/** IDX-705: recap facts, New chat suggestions and merged-PR detection read from stored rows only. */

const NOW = 100 * DAY_MS;
const text = (t: string): string => JSON.stringify([{ type: 'text', text: t }]);
let rowSeq = 0;
const add = (db: Db, sessionId: string, role: string, parts: unknown, ts: number): void => {
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(`m${++rowSeq}`, sessionId, role, typeof parts === 'string' ? parts : JSON.stringify(parts), ts);
};

function seed(): Db {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('11111111-1111-4111-8111-111111111111', 'idx', '/a', 'repo', 1, 1), ('22222222-2222-4222-8222-222222222222', 'site', '/b', 'repo', 1, 1)").run();
  const s = db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, archived, preview) VALUES (?, ?, 'personal', 'claude', ?, 'idle', 1, 1, ?, ?, ?)");
  const P1 = '11111111-1111-4111-8111-111111111111';
  const P2 = '22222222-2222-4222-8222-222222222222';
  s.run('a', P1, 'Labels for chats', NOW - DAY_MS, 0, 'IDX-702 chat labels from the ticket');
  s.run('b', P1, 'Sidebar websocket reconnect', NOW - 2 * DAY_MS, 0, 'fix the websocket reconnect logic in the sidebar');
  s.run('c', P1, 'Old websocket work', NOW - 20 * DAY_MS, 0, 'websocket reconnect logic again'); // outside 14 days
  s.run('d', P2, 'Other project websocket reconnect', NOW - DAY_MS, 0, 'websocket reconnect elsewhere');
  s.run('e', P1, 'Archived websocket reconnect', NOW - DAY_MS, 1, 'websocket reconnect');
  return db;
}

describe('patterns', () => {
  it('finds ticket keys, branch names and match words', () => {
    expect(ticketKeys('see IDX-705 and ROS-12, not idx-9')).toEqual(['IDX-705', 'ROS-12']);
    expect(branchTokens('on feat/IDX-705-recap-suggest-park, then fix/tabs.')).toEqual(['feat/IDX-705-recap-suggest-park', 'fix/tabs']);
    expect(matchWords('Please fix the WebSocket reconnect for IDX-1 on feat/x https://a.b/c')).toEqual(['websocket', 'reconnect']);
  });
});

describe('recap', () => {
  it('quotes first and last asks, last reply, files once with summed counts, ticket, context size, compacted, PR merged by the chat', () => {
    const db = seed();
    add(db, 'a', 'user', text('Start IDX-702 labels'), 10);
    add(db, 'a', 'assistant', text('Working on it'), 11);
    add(db, 'a', 'user', [{ type: 'tool_result', id: 't0', output: 'x', isError: false }], 12); // no text: not an ask
    add(db, 'a', 'system', [{ type: 'files_changed', files: [{ path: 'a.ts', add: 3, del: 1 }, { path: 'b.ts', add: 2, del: 0 }] }], 13);
    add(db, 'a', 'system', [{ type: 'files_changed', files: [{ path: 'a.ts', add: 1, del: 1 }] }], 14);
    add(db, 'a', 'system', [{ type: 'usage', inputTokens: 900_000, lastInputTokens: 210_000, outputTokens: 1, durationMs: 1, costUsd: 0, totalCostUsd: 0, totalTokens: 1 }], 15);
    add(db, 'a', 'system', [{ type: 'notice', kind: 'compact', title: 'Compacted' }], 16);
    add(db, 'a', 'user', text('now open the PR'), 17);
    add(db, 'a', 'assistant', [{ type: 'text', text: 'Opened https://github.com/emberyard/idx/pull/470' }, { type: 'tool_use', id: 'tm', name: 'Bash', input: { command: 'gh pr merge 470 --squash --delete-branch' } }], 18);
    add(db, 'a', 'user', [{ type: 'tool_result', id: 'tm', output: '', isError: false }], 19);
    add(db, 'a', 'assistant', text('Merged and the branch is gone.'), 20);
    const r = new ChatRecapReader(db).recap({ id: 'a', kind: 'claude', title: 'Labels for chats' }, '/x/a.jsonl');
    expect(ChatRecap.parse(r)).toEqual(r);
    expect(r.firstAsks[0]).toBe('Start IDX-702 labels');
    expect(r.lastAsks.at(-1)).toBe('now open the PR');
    expect(r.lastReply).toBe('Merged and the branch is gone.');
    expect(r.files).toEqual({ count: 2, add: 6, del: 2, paths: ['a.ts', 'b.ts'] });
    expect(r.ticket).toBe('IDX-702');
    expect(r.contextTokens).toBe(210_000);
    expect(r.compacted).toBe(true);
    expect(r.pr).toEqual({ url: 'https://github.com/emberyard/idx/pull/470', number: 470, merged: true, mergedAt: 19 });
    expect(r.transcriptPath).toBe('/x/a.jsonl');
  });

  it('unknown stays unknown: no usage, zero usage, a failed or --auto merge are not facts', () => {
    const db = seed();
    add(db, 'b', 'user', text('hi'), 1);
    add(db, 'b', 'system', [{ type: 'usage', inputTokens: 0, outputTokens: 0, durationMs: 1, costUsd: 0, totalCostUsd: 0, totalTokens: 0 }], 2);
    add(db, 'b', 'assistant', [{ type: 'tool_use', id: 'x1', name: 'Bash', input: { command: 'gh pr merge 5 --auto' } }, { type: 'tool_use', id: 'x2', name: 'Bash', input: { command: 'gh pr merge 5' } }], 3);
    add(db, 'b', 'user', [{ type: 'tool_result', id: 'x1', output: '', isError: false }, { type: 'tool_result', id: 'x2', output: 'not mergeable', isError: true }], 4);
    add(db, 'b', 'assistant', text('see https://github.com/o/r/pull/5'), 5);
    const reader = new ChatRecapReader(db);
    const r = reader.recap({ id: 'b', kind: 'claude', title: 't' }, null);
    expect(r.contextTokens).toBeNull();
    expect(r.pr).toEqual({ url: 'https://github.com/o/r/pull/5', number: 5, merged: false });
    expect(r.ticket).toBeNull();
    expect(r.files.count).toBe(0);
    expect(reader.mergedChats()).toEqual([]);
  });

  it('mergedChats lists only live chats that merged', () => {
    const db = seed();
    for (const sid of ['a', 'e']) {
      add(db, sid, 'assistant', [{ type: 'tool_use', id: `u${sid}`, name: 'Bash', input: { command: 'gh pr merge 9 --squash' } }], 5);
      add(db, sid, 'user', [{ type: 'tool_result', id: `u${sid}`, output: '', isError: false }], 6);
    }
    expect(new ChatRecapReader(db).mergedChats()).toEqual([{ sessionId: 'a', mergedAt: 6 }]);
  });
});

describe('suggest', () => {
  const P1 = '11111111-1111-4111-8111-111111111111';
  it('ticket first, then words; same project, last 14 days, never archived', () => {
    const db = seed();
    const reader = new ChatRecapReader(db);
    const hits = reader.suggest({ text: 'continue IDX-702 and the websocket reconnect', projectId: P1 }, { now: NOW, ftsReady: false });
    hits.forEach((h) => ChatSuggestion.parse(h));
    expect(hits.map((h) => [h.sessionId, h.tier])).toEqual([['a', 'ticket'], ['b', 'words']]);
    expect(hits[1]!.matched).toEqual(['websocket', 'reconnect']);
    // No project: every project's chats.
    expect(reader.suggest({ text: 'websocket reconnect', projectId: null }, { now: NOW, ftsReady: false }).map((h) => h.sessionId).sort()).toEqual(['b', 'd']);
  });

  it('one shared word is not enough; a single typed word suggests nothing', () => {
    const reader = new ChatRecapReader(seed());
    expect(reader.suggest({ text: 'websocket', projectId: P1 }, { now: NOW, ftsReady: false })).toEqual([]);
    expect(reader.suggest({ text: 'websocket billing invoices', projectId: P1 }, { now: NOW, ftsReady: false })).toEqual([]);
  });

  it('uses the FTS index for words and branches said inside the chat', () => {
    const db = seed();
    const idx = new ChatSearchIndex(db);
    add(db, 'a', 'user', text('push it to feat/labels-redo please'), NOW - DAY_MS);
    add(db, 'a', 'assistant', text('the tooltip renderer now caches glyphs'), NOW - DAY_MS);
    idx.fillAll();
    const reader = new ChatRecapReader(db);
    expect(reader.suggest({ text: 'back on feat/labels-redo', projectId: P1 }, { now: NOW, ftsReady: idx.ready() }).map((h) => [h.sessionId, h.tier])).toEqual([['a', 'branch']]);
    expect(reader.suggest({ text: 'tooltip glyphs are blurry', projectId: P1 }, { now: NOW, ftsReady: idx.ready() }).map((h) => h.sessionId)).toEqual(['a']);
  });
});
