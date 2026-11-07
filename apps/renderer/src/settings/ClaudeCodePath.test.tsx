import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ClaudeCheck } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { CLI_PATH } from '#config';
import { ClaudeCodePath, claudeStatusLine, shellEnvLine } from './ClaudeCodePath';

describe('Settings ▸ Claude Code path (IDX-47)', () => {
  it('shows what will run; Detect fills in what IDX finds on its own and saves it', async () => {
    let saved = '';
    const client = createFakeHost({
      'settings.get': () => ({ sandboxCleanupDays: 14, claudePath: saved }),
      'settings.set': (p) => { saved = p.claudePath ?? saved; return { sandboxCleanupDays: 14, claudePath: saved }; },
      'claude.check': (p): ClaudeCheck => (p.ignoreSetting || !saved
        ? { found: true, path: '/opt/homebrew/bin/claude', source: 'login-shell', version: '2.1.295', signedIn: true, tried: [] }
        : { found: true, path: saved, source: 'setting', version: '2.1.295', signedIn: true, tried: [] }),
    });
    const { user } = renderWithIdx(<ClaudeCodePath />, { client });
    expect(await screen.findByText(/Claude Code 2\.1\.295 at \/opt\/homebrew\/bin\/claude \(from your shell PATH\) · signed in/)).toBeInTheDocument();
    const field = screen.getByRole('textbox', { name: 'Claude Code path' });
    expect(field).toHaveAttribute('placeholder', 'Automatic');
    await user.click(screen.getByRole('button', { name: 'Detect' }));
    await waitFor(() => expect(saved).toBe('/opt/homebrew/bin/claude'));
    expect(client.calls.find((c) => c.method === 'claude.check' && (c.params as { ignoreSetting?: boolean }).ignoreSetting)).toBeTruthy();
    await waitFor(() => expect(field).toHaveValue('/opt/homebrew/bin/claude'));
    expect(await screen.findByText(/\(from this setting\)/)).toBeInTheDocument();
  });

  it('a typed path is saved on Enter and re-checked; a broken one says why', async () => {
    let saved = '';
    const client = createFakeHost({
      'settings.get': () => ({ sandboxCleanupDays: 14, claudePath: saved }),
      'settings.set': (p) => { saved = p.claudePath ?? saved; return { sandboxCleanupDays: 14, claudePath: saved }; },
      'claude.check': (): ClaudeCheck => (saved
        ? { found: false, signedIn: null, tried: [saved, '/x'], ignoredPath: saved, error: 'Claude Code not found — install it or set its path in Settings' }
        : { found: true, path: '/a/claude', source: 'common', version: '2.1.0', signedIn: null, tried: [] }),
    });
    const { user } = renderWithIdx(<ClaudeCodePath />, { client });
    await screen.findByText(/Claude Code 2\.1\.0 at \/a\/claude/);
    await user.type(screen.getByRole('textbox', { name: 'Claude Code path' }), '/nope/claude{Enter}');
    await waitFor(() => expect(saved).toBe('/nope/claude'));
    const status = await screen.findByTestId('claude-path-status');
    await waitFor(() => expect(status).toHaveAttribute('data-found', 'false'));
    expect(status).toHaveTextContent('/nope/claude is set as the path but is not an executable, so it was skipped.');
  });

  it('status line wording', () => {
    expect(claudeStatusLine({ found: true, path: '/c', source: 'common', version: '1.0.0', signedIn: false, tried: [], ignoredPath: '/bad' }))
      .toBe('Claude Code 1.0.0 at /c (from a standard install location) · not signed in — /bad is not an executable, so it was skipped.');
    expect(claudeStatusLine({ found: false, path: '/bin/false', signedIn: null, tried: [], error: '/bin/false is not a working Claude Code' })).toBe('/bin/false is not a working Claude Code');
  });
});

describe('verifier defect 4: a skipped path is named even when nothing is found', () => {
  it('status line', () => {
    expect(claudeStatusLine({ found: false, signedIn: null, tried: ['/nope/claude'], ignoredPath: '/nope/claude', error: 'Claude Code not found — install it or set its path in Settings' }))
      .toBe('/nope/claude is set as the path but is not an executable, so it was skipped.');
    expect(claudeStatusLine({ found: false, signedIn: null, tried: ['/nope/claude'], error: 'Claude Code not found — install it or set its path in Settings' }))
      .toBe(CLI_PATH.missingHere);
  });
});

describe('Settings ▸ Claude Code ▸ shell environment (Dock launch fix)', () => {
  const base = { shell: '/bin/zsh', resolvedAt: 1, imported: ['PATH'] };
  it('shows the PATH children get and its source; Refresh re-resolves it and re-checks claude', async () => {
    let refreshed = 0;
    const client = createFakeHost({
      'claude.check': (): ClaudeCheck => ({ found: true, path: '/opt/homebrew/bin/claude', source: 'login-shell', version: '2.1.295', signedIn: true, tried: [] }),
      'shellEnv.status': () => ({ ...base, source: 'fallback', path: '/opt/homebrew/bin:/usr/bin', durationMs: 10000, timedOut: true, error: 'timed out after 10000 ms' }),
      'shellEnv.refresh': () => { refreshed++; return { ...base, source: 'login-shell', path: '/Users/me/.nvm/versions/node/v22/bin:/opt/homebrew/bin:/usr/bin', durationMs: 412, timedOut: false }; },
    });
    const { user } = renderWithIdx(<ClaudeCodePath />, { client });
    const box = await screen.findByTestId('shell-env-status');
    expect(box).toHaveAttribute('data-source', 'fallback');
    expect(box).toHaveTextContent('/bin/zsh timed out (timed out after 10000 ms); using the usual install folders');
    const checks = () => client.calls.filter((c) => c.method === 'claude.check').length;
    const before = checks();
    await user.click(screen.getByRole('button', { name: 'Refresh login shell' }));
    await waitFor(() => expect(screen.getByTestId('shell-env-status')).toHaveAttribute('data-source', 'login-shell'));
    expect(refreshed).toBe(1);
    // ticket 82: the PATH sits behind a disclosure, one entry per line (ticket 251: the one fold primitive, closed until opened).
    expect(screen.queryByLabelText('Tools PATH')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Tools PATH from your login shell/ }));
    expect(screen.getByLabelText('Tools PATH').textContent).toBe('/Users/me/.nvm/versions/node/v22/bin\n/opt/homebrew/bin\n/usr/bin');
    await waitFor(() => expect(checks()).toBeGreaterThan(before));
  });

  it('line wording', () => {
    expect(shellEnvLine({ ...base, source: 'login-shell', path: '/a', durationMs: 412.4, timedOut: false })).toBe('Tools PATH from your login shell (/bin/zsh, 412 ms)');
    expect(shellEnvLine({ ...base, source: 'fallback', path: '/a', durationMs: 5, timedOut: false })).toBe('Tools PATH /bin/zsh failed; using the usual install folders');
  });
});
