import { describe, expect, it } from 'vitest';
import { firstSend, firstSendKey, rpcReason, type FirstSendMade } from '../src/index.ts';

/** FS-11: a phone New chat whose first send failed sends again into the chat it made; never a second chat or folder. */
describe('firstSend', () => {
  const run = () => {
    const calls: string[] = [];
    let made: FirstSendMade<{ id: string }> | null = null;
    let failNext = true;
    let n = 0;
    const tap = (key = firstSendKey(['p', 'claude', 'me', '', 'ask'])) => firstSend({
      made, key,
      create: async () => { calls.push('create'); return { id: `s${++n}` }; },
      onMade: (m) => { made = m; },
      send: async (s) => { calls.push(`send:${s.id}`); if (failNext) { failNext = false; throw new Error('Send failed: the agent stopped'); } },
    });
    return { calls, tap };
  };

  it('a failed first send keeps the chat; the next tap sends into it', async () => {
    const { calls, tap } = run();
    await expect(tap()).rejects.toThrow();
    await expect(tap()).resolves.toEqual({ id: 's1' });
    expect(calls).toEqual(['create', 'send:s1', 'send:s1']);
  });

  it('a different choice after the failure (another project or agent) is a new chat', async () => {
    const { calls, tap } = run();
    await expect(tap()).rejects.toThrow();
    await tap(firstSendKey(['q', 'claude', 'me', '', 'ask']));
    expect(calls).toEqual(['create', 'send:s1', 'create', 'send:s2']);
  });

  it('the error reads in plain words', () => {
    expect(rpcReason('Error: ECONNRESET at socket.js:12').text).not.toMatch(/ECONNRESET|socket\.js/);
  });
});
