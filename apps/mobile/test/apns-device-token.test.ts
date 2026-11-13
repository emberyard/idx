// @ts-nocheck
import { beforeEach, describe, expect, it } from '@jest/globals';
import { offerApnsDeviceToken, resetApnsTokenForTests } from '../src/apns/device-token';
import type { ApnsTokenSource } from '../src/apns/device-token';

function source(over: Partial<ApnsTokenSource> & { tokenValue?: string; permissionValue?: 'granted' | 'denied' | 'undetermined' } = {}): ApnsTokenSource & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async permission() {
      calls.push('permission');
      return over.permissionValue ?? 'undetermined';
    },
    async request() {
      calls.push('request');
      return over.permissionValue === 'denied' ? 'denied' : 'granted';
    },
    async token() {
      calls.push('token');
      return over.tokenValue ?? 'aabbccddeeff0011';
    },
    ...over,
  };
}

beforeEach(() => {
  resetApnsTokenForTests();
});

describe('APNs device token', () => {
  it('does not ask or send on first launch', async () => {
    const src = source();
    const sent: string[] = [];
    const result = await offerApnsDeviceToken({
      moment: 'launch',
      paired: true,
      useAnywhere: true,
      previousToken: null,
      source: src,
      send: (token) => { sent.push(token); },
    });
    expect(result).toBe('skipped');
    expect(src.calls).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('sends nothing when permission is denied', async () => {
    const src = source({ permissionValue: 'denied' });
    const sent: string[] = [];
    const result = await offerApnsDeviceToken({
      moment: 'after-pair',
      paired: true,
      useAnywhere: true,
      previousToken: null,
      source: src,
      send: (token) => { sent.push(token); },
    });
    expect(result).toBe('denied');
    expect(src.calls).toEqual(['permission', 'request']);
    expect(sent).toEqual([]);
  });

  it('sends the new token when it changes and skips an unchanged one', async () => {
    const sent: string[] = [];
    const first = await offerApnsDeviceToken({
      moment: 'token-change',
      paired: true,
      useAnywhere: true,
      previousToken: 'aabbccddeeff0011',
      source: source({ permissionValue: 'granted', tokenValue: '1122334455667788' }),
      send: (token) => { sent.push(token); },
    });
    const same = await offerApnsDeviceToken({
      moment: 'token-change',
      paired: true,
      useAnywhere: true,
      previousToken: '1122334455667788',
      source: source({ permissionValue: 'granted', tokenValue: '1122334455667788' }),
      send: (token) => { sent.push(token); },
    });
    expect(first).toBe('sent');
    expect(same).toBe('unchanged');
    expect(sent).toEqual(['1122334455667788']);
  });

  it('sends nothing when Use anywhere is off', async () => {
    const src = source({ permissionValue: 'granted' });
    const sent: string[] = [];
    const result = await offerApnsDeviceToken({
      moment: 'after-pair',
      paired: true,
      useAnywhere: false,
      previousToken: null,
      source: src,
      send: (token) => { sent.push(token); },
    });
    expect(result).toBe('skipped');
    expect(src.calls).toEqual([]);
    expect(sent).toEqual([]);
  });
});
