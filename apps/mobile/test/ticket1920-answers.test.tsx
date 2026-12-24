import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { Connection } from '@idx/phone-core';
import { SEND_LATENCY } from '@idx/protocol/config';
import { PHONE_CONNECTION } from '@idx/protocol/config-phone-connection';
import { openPhoneStore, keptStorage } from '../src/phoneStore';
import { dropHeldAnswers, resetPendingAllows, restoreAnswers, sendAnswer } from '../src/safeAllow';
import { useApp } from '../src/store';

/** Ticket 1920: an Allow or Deny held during a drop survives a restart, or is said as not given; never applied to a changed request. */
const request = (command: string) => ({ id: 'r1', sessionId: 's1', ts: 1, tool: 'Bash', input: { command } });
const away = { call: jest.fn(async () => { throw new Error('offline'); }) } as unknown as Connection;
const mac = (command: string) => {
  const call = jest.fn(async (m: string) => (m === 'session.messages' ? { messages: [], pendingPermissions: [request(command)] } : {}));
  return { conn: { call } as unknown as Connection, answers: () => call.mock.calls.filter(([m]) => m === 'session.answerPermission') };
};
const settle = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
/** Allow pressed with the Mac out of reach, then the app ends. */
async function heldThenKilled() {
  useApp.setState({ waiting: { s1: request('ls') as never }, inboxNote: null });
  sendAnswer(away, { sessionId: 's1', permissionId: 'r1', decision: 'allow' });
  await settle();
  dropHeldAnswers();
}

openPhoneStore('http://mac-1920');
afterEach(() => { resetPendingAllows(); jest.useRealTimers(); });

describe('held answers', () => {
  it('goes after a restart when the request is unchanged, once', async () => {
    await heldThenKilled();
    const m = mac('ls');
    restoreAnswers(m.conn);
    await settle();
    expect(m.answers()).toHaveLength(1);
    expect(keptStorage.getItem('answers')).toBeNull();
  });

  it('is not given when the request changed', async () => {
    await heldThenKilled();
    const m = mac('rm -rf build');
    restoreAnswers(m.conn);
    await settle();
    expect(m.answers()).toHaveLength(0);
    expect(useApp.getState().inboxNote).toBe(PHONE_CONNECTION.sending.copy.answerChanged);
  });

  it('is not given when it waited too long', async () => {
    jest.useFakeTimers();
    await heldThenKilled();
    jest.setSystemTime(Date.now() + SEND_LATENCY.resendAheadMs);
    const m = mac('ls');
    restoreAnswers(m.conn);
    await settle();
    expect(m.answers()).toHaveLength(0);
    expect(useApp.getState().inboxNote).toBe(PHONE_CONNECTION.sending.copy.answerTooOld);
  });
});
