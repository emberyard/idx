import { describe, expect, it } from '@jest/globals';
import { apnsRegisterParams, rememberPushKey, shouldSendApnsRegister } from '../src/apns/register';

const TOKEN = 'ab'.repeat(32);
const key = new Uint8Array(32);
key[0] = 7;

describe('APNs register on the encrypted session', () => {
  it('sends after pairing and again when the token changes', async () => {
    expect(shouldSendApnsRegister({ paired: false, token: TOKEN, previousToken: null })).toBe(false);
    expect(shouldSendApnsRegister({ paired: true, token: TOKEN, previousToken: null })).toBe(true);
    expect(shouldSendApnsRegister({ paired: true, token: TOKEN, previousToken: TOKEN })).toBe(false);
    expect(shouldSendApnsRegister({ paired: true, token: 'cd'.repeat(32), previousToken: TOKEN })).toBe(true);
    const params = apnsRegisterParams(TOKEN.toUpperCase(), key);
    expect(params.token).toBe(TOKEN);
    expect(params.key.length).toBeGreaterThan(0);
    expect(params.key.includes('+')).toBe(false);
    expect(JSON.stringify(params).includes('7,0,0')).toBe(false);
    const writes: Array<{ name: string; value: string; group: string }> = [];
    await rememberPushKey(key, async (name, value, options) => {
      writes.push({ name, value, group: options.accessGroup });
      expect(options.keychainAccessible).toBe('AFTER_FIRST_UNLOCK');
      expect(options.keychainService).toBe('idx.apns');
    });
    expect(writes).toEqual([{ name: 'idx.apns.pushKey', value: params.key, group: 'dev.emberyard.idx.phone.push' }]);
  });
});
