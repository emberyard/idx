import { afterEach, describe, expect, it } from 'vitest';
import type { HostSettings } from '@idx/protocol/schemas';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

// Ticket 1926: the restart question promises "continues by itself" only for the chats the next start would really carry on.
let env: SessionEnv;
let settings: Partial<HostSettings> = {};
const make = () => {
  settings = {};
  env = makeSessionEnv({ holdPrefix: '!hold', settings: { get: () => ({ sandboxCleanupDays: 0, ...settings }) as HostSettings } });
  env.sessions.snapshots.beginTurn = () => undefined;
};
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

const working = async () => {
  const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
  await env.sessions.send(s.id, { text: '!hold build it' });
  return s;
};

describe('ticket 1926: restart preview', () => {
  it('says carries for a working chat, stops when carrying on is off, and lists no idle chat', async () => {
    make();
    const s = await working();
    await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect((await env.sessions.restartPreview()).chats).toEqual([{ sessionId: s.id, after: 'carries' }]);
    settings = { autoContinueInterrupted: false };
    expect((await env.sessions.restartPreview()).chats).toEqual([{ sessionId: s.id, after: 'stops' }]);
  });

  it('counts the start this restart adds: after too many starts in a row nothing is promised', async () => {
    make();
    const s = await working();
    for (let i = 0; i < 3; i++) env.sessions.restart.noteLaunch();
    expect((await env.sessions.restartPreview()).chats).toEqual([{ sessionId: s.id, after: 'stops' }]);
  });
});
