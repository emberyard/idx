import { describe, expect, it } from 'vitest';
import { PHONE_UPDATES, phoneUpdateUrl } from '../src/config-phone-updates.js';

describe('the update address for a Tailscale or away origin (IDX-1682)', () => {
  it('is the origin plus the manifest path, https only', () => {
    expect(phoneUpdateUrl('https://mac.tail1.ts.net')).toBe(`https://mac.tail1.ts.net${PHONE_UPDATES.manifestPath}`);
    expect(phoneUpdateUrl('https://mac.example.com:8443')).toBe(`https://mac.example.com:8443${PHONE_UPDATES.manifestPath}`);
  });
  it('is refused for plain http, a path, a login or a non-address', () => {
    expect(phoneUpdateUrl('http://100.101.2.3:47625')).toBeNull();
    expect(phoneUpdateUrl('http://mac.local:47625')).toBeNull();
    expect(phoneUpdateUrl('https://mac.tail1.ts.net/pair')).toBeNull();
    expect(phoneUpdateUrl('https://u:p@mac.tail1.ts.net')).toBeNull();
    expect(phoneUpdateUrl('relay+wss://relay.example/v1/rooms/ab')).toBeNull();
    expect(phoneUpdateUrl('nope')).toBeNull();
  });
});
