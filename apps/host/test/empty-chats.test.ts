import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/** ticket 176: chats that never got a message (left by v0.1.17/18 "New chat") are archived, reversibly, with a reason. */
describe('ticket 176 empty chat sweep', () => {
  let env: SessionEnv;
  afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });
  const IDLE = 10 * 60_000;

  it('archives an idle chat with zero messages (reason empty), keeps it in place, and Restore brings it back', async () => {
    env = makeSessionEnv({ settings: { get: () => ({ sandboxCleanupDays: 0, tidyEmptyChats: true }) } });
    const blank = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.tick(IDLE + 1);
    expect(await env.sessions.archiveEmptyChats(IDLE)).toEqual([blank.id]);
    expect(env.sessions.get(blank.id)).toMatchObject({ archived: true, archivedReason: 'empty' });
    expect(env.sessions.takeEmptySweepCount()).toBe(1);
    expect(env.sessions.takeEmptySweepCount()).toBe(0);
    expect(env.sessions.unarchive(blank.id).archived).toBe(false);
  });

  it('never touches: a chat with a message, a young one, a pinned one, a handed-off one, or a terminal chat', async () => {
    env = makeSessionEnv({ settings: { get: () => ({ sandboxCleanupDays: 0, tidyEmptyChats: true }) } });
    const talked = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(talked.id, { text: 'hi' });
    const pinned = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.sessions.setPinned(pinned.id, true);
    const terminal = await env.sessions.create({ projectId: env.projectId, kind: 'claude', deferStart: true });
    env.deps.db.prepare("INSERT INTO windows (id, bounds, project_ids, layout, updated_at) VALUES ('w1', '{}', '[]', ?, 1)").run(JSON.stringify({ terminals: { [env.projectId]: [{ id: 't1', launch: { type: 'claude-handoff', sessionId: terminal.id } }] } }));
    // IDX-191: the chat in front (or popped out) is named in a layout: someone may be typing its first message.
    const front = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.deps.db.prepare("INSERT INTO windows (id, bounds, project_ids, layout, updated_at) VALUES ('w2', '{}', '[]', ?, 1)").run(JSON.stringify({ activeSessionByProject: { [env.projectId]: front.id } }));
    env.tick(5 * 60_000);
    const young = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.tick(IDLE);
    expect(await env.sessions.archiveEmptyChats(IDLE)).toEqual([]);
    for (const s of [talked, pinned, terminal, young, front]) expect(env.sessions.get(s.id).archived).toBe(false);
  });

  it('IDX-192: the ongoing sweep is off by default (unset or off); only the one-time pass archives leftovers', async () => {
    env = makeSessionEnv({ settings: { get: () => ({ sandboxCleanupDays: 0 }) } });
    const blank = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const pinned = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.sessions.setPinned(pinned.id, true);
    env.tick(IDLE + 1);
    expect(await env.sessions.archiveEmptyChats(IDLE)).toEqual([]);
    expect(env.sessions.get(blank.id).archived).toBe(false);
    // The one-time pass keeps every exclusion and the usual notice count.
    expect(await env.sessions.archiveEmptyChats(IDLE, { once: true })).toEqual([blank.id]);
    expect(env.sessions.get(pinned.id).archived).toBe(false);
    expect(env.sessions.takeEmptySweepCount()).toBe(1);
    expect(env.sessions.unarchive(blank.id).archived).toBe(false);
  });
});
