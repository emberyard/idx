import { describe, expect, it } from 'vitest';
import { PRODUCT_NAME, appIdentity } from '@idx/protocol/config';
import { updaterChannel } from './channel';

describe('updater channel (IDX-1113)', () => {
  it('stable and dev stay on latest with prereleases off', () => {
    expect(updaterChannel(PRODUCT_NAME)).toEqual({ channel: 'latest', allowPrerelease: false, allowDowngrade: false });
    expect(updaterChannel(appIdentity('dev').productName)).toEqual({ channel: 'latest', allowPrerelease: false, allowDowngrade: false });
  });
  it('nightly follows the nightly channel only', () => {
    expect(updaterChannel(appIdentity('nightly').productName)).toEqual({ channel: 'nightly', allowPrerelease: true, allowDowngrade: true });
  });
});
