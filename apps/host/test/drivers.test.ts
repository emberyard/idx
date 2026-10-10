import { describe, expect, it } from 'vitest';
import { ClaudeDriver } from '@idx/adapter-claude';
import { ENV_FAKE_DRIVER } from '@idx/protocol/config';
import { defaultDrivers } from '../src/drivers.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';

describe('defaultDrivers', () => {
  it('registers the real Claude driver by default', () => {
    const drivers = defaultDrivers({ HOME: '/tmp/idx-home' });
    const d = drivers.claude?.('s1');
    expect(d).toBeInstanceOf(ClaudeDriver);
    expect(d?.kind).toBe('claude');
    expect(d?.sessionId).toBe('s1');
  });
  it('swaps in the fake driver when IDX_FAKE_DRIVER=1', () => {
    const drivers = defaultDrivers({ [ENV_FAKE_DRIVER]: '1' });
    expect(drivers.claude?.('s2')).toBeInstanceOf(FakeDriver);
  });
});
