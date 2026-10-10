import { describe, expect, it } from 'vitest';
import { hostSocketUrl, toHostInfo } from './endpoint';

describe('host endpoint', () => {
  it('builds the loopback ws url with an encoded token', () => {
    expect(hostSocketUrl({ port: 4100, token: 'a b/+' })).toBe('ws://127.0.0.1:4100/?token=a%20b%2F%2B');
    expect(toHostInfo({ port: 4100, token: 't' })).toEqual({ url: 'ws://127.0.0.1:4100/?token=t', port: 4100, token: 't' });
  });
});
