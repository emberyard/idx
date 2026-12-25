import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { Connection } from '@idx/phone-core';
import { SEND_LATENCY } from '@idx/protocol/config';
import { PHONE_CONNECTION } from '@idx/protocol/config-phone-connection';
import { restoreTidies } from '../src/chatTidy';
import { keptStorage, openPhoneStore } from '../src/phoneStore';
import { dropHeldAnswers, resetPendingAllows, sendTidy } from '../src/safeAllow';
import { useApp } from '../src/store';

/** Ticket 2010: a Later or Archive held while the Mac is away survives a restart, and never runs late. */
const mac = (attention: unknown[] = []) => {
  const call = jest.fn(async (m: string) => (m === 'attention.list' ? attention : m === 'session.archive' ? { id: 's1', archived: true } : []));
  return { conn: { call } as unknown as Connection, archives: () => call.mock.calls.filter(([m]) => m === 'session.archive') };
};
const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };
async function heldThenKilled() {
  useApp.setState({ inboxNote: null, attention: [] });
  sendTidy({ chatId: 's1', say: 'archive', mark: '', at: Date.now() }, async () => 'away', 'failed');
  await settle();
  dropHeldAnswers();
}

openPhoneStore('http://mac-2010');
afterEach(() => { resetPendingAllows(); jest.useRealTimers(); });

describe('held Later and Archive', () => {
  it('goes after a restart, once', async () => {
    await heldThenKilled();
    const m = mac();
    restoreTidies(m.conn);
    await settle();
    expect(m.archives()).toHaveLength(1);
    expect(keptStorage.getItem('tidies')).toBeNull();
  });

  it('leaves a chat that has something new to say', async () => {
    await heldThenKilled();
    const m = mac([{ sessionId: 's1', kind: 'done', since: 5 }]);
    restoreTidies(m.conn);
    await settle();
    expect(m.archives()).toHaveLength(0);
  });

  it('is not sent when it waited too long, and says so', async () => {
    jest.useFakeTimers();
    await heldThenKilled();
    jest.setSystemTime(Date.now() + SEND_LATENCY.resendAheadMs);
    const m = mac();
    restoreTidies(m.conn);
    await settle();
    expect(m.archives()).toHaveLength(0);
    expect(useApp.getState().inboxNote).toBe(PHONE_CONNECTION.sending.copy.tidyTooOld);
  });
});
