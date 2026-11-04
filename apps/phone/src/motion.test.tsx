import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Permission } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { PermissionCard } from './parts/PermissionCard';
import { Home } from './screens/Home';
import { NO_SAFETY, usePhone } from './store';

/** IDX-942: loading marks end when the work ends, never spin over a failure, and follow one motion language. */
const W = PHONE_WEB.copy;
const css = readFileSync(join(__dirname, 'styles.css'), 'utf8');
const reset = () => usePhone.setState({ conn: 'online', projects: [], sessions: {}, attention: [], snoozes: [], profiles: [], chats: {}, safety: NO_SAFETY, results: {}, catchUp: [], loadedAt: null, loadFailed: null, fromCache: false, lastOnlineAt: null, waiting: {} });
afterEach(() => { cleanup(); reset(); });

describe('no loader left on for ever', () => {
  it('the first lists failing ends the skeleton with the reason and Try again, which loads again', async () => {
    reset();
    const call = vi.fn(async () => { throw new Error('boom'); });
    usePhone.setState({ loadFailed: 'timed out' });
    render(<ConnContext.Provider value={{ call, retryNow: vi.fn() } as unknown as Connection}><Home /></ConnContext.Provider>);
    expect(screen.queryByTestId('skeleton')).toBeNull();
    expect(screen.getByTestId('lists-failed').textContent).toContain(W.mac.listsFailed);
    await userEvent.click(screen.getByTestId('lists-retry'));
    expect(call).toHaveBeenCalled();
    await waitFor(() => expect(usePhone.getState().loadFailed).toBe('boom'));
  });
  it('an answered request whose resolving event never arrives does not leave its buttons disabled', async () => {
    reset();
    const call = vi.fn(async () => ({}));
    const p = { id: 'r1', sessionId: 's1', tool: 'Bash', ts: 1, input: { command: 'rm -rf build' }, risk: { level: 'serious', reason: 'x' } } as unknown as Permission;
    render(<ConnContext.Provider value={{ call, retryNow: vi.fn() } as unknown as Connection}><PermissionCard sessionId="s1" p={p} /></ConnContext.Provider>);
    await userEvent.click(screen.getByTestId('deny'));
    expect(call).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId('deny')).not.toBeDisabled());
  });
});

describe('one motion language (docs/design/motion-language.md)', () => {
  it('every repeating mark uses the shared periods, never a literal one', () => {
    const literal = css.match(/animation:\s*pulse\s+[\d.]+m?s/g) ?? [];
    expect(literal).toEqual([]);
    expect(css).toMatch(/\.dot-working \{[^}]*var\(--idx-motion-pulse-period\)/);
    expect(css).toMatch(/\.skeleton-row i \{[^}]*var\(--idx-motion-skeleton-period\)/);
  });
  it('reduced motion: working marks breathe slowly instead of freezing, and the hold-to-allow fill keeps its real time', () => {
    const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(block).toMatch(/\.dot-working, \.pulse, \.mac-dot-wait, \.skeleton-row i \{ animation: pulse var\(--idx-motion-loader-breathe\)/);
    expect(block).toMatch(/\.btn-hold\.is-holding \.hold-fill \{ transition: transform var\(--hold-ms\) linear !important; \}/);
  });
  it('while the Mac is not connected a working dot is still (the last known status is not shown as live)', () => {
    expect(css).toMatch(/:root:not\(\[data-conn="online"\]\) :is\(\.dot-working, \.pulse\) \{ animation: none !important;/);
  });
});
