import { describe, expect, it } from 'vitest';
import { tailscaleCliEnv } from '../src/phone/tailscale.js';

describe('IDX-1689 Tailscale CLI env', () => {
  it('always asks the app binary to act as the CLI, even with no TERM, and keeps the rest of the env', () => {
    const env = tailscaleCliEnv({ HOME: '/Users/x', PATH: '/usr/bin' });
    expect(env.TAILSCALE_BE_CLI).toBe('1');
    expect(env.HOME).toBe('/Users/x');
    expect(env.TERM).toBeUndefined();
  });
});
