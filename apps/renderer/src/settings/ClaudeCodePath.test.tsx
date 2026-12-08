import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ClaudeCheck } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { openFolds } from '../test/openFolds';
import { CLI_PATH } from '#config';
import { claudeStatusLine, shellEnvLine } from './ClaudeCodePath';
import { SettingsView } from './SettingsView';

/** ticket 1165: the path is the Claude card's line on Accounts & agents; Detect is in the card's ⋯ menu. */
const open = (client: ReturnType<typeof createFakeHost>) => renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles' } });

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
    const { user } = open(client);
    await openFolds();
    await screen.findByRole('textbox', { name: 'Claude Code path' });
    await user.click((await screen.findAllByRole('button', { name: 'Details' }))[0]!); // IDX-1183 r2: the status line is behind Details
    expect(await screen.findByText(/Claude Code 2\.1\.295 at \/opt\/homebrew\/bin\/claude \(from your shell PATH\) · signed in/)).toBeInTheDocument();
    const field = screen.getByRole('textbox', { name: 'Claude Code path' });
    expect(field).toHaveAttribute('placeholder', 'Automatic');
    await user.click(screen.getByRole('button', { name: 'Claude agent: more' }));
    await user.click(await screen.findByRole('menuitem', { name: /^Detect/ }));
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
        ? { found: false, signedIn: null, tried: [saved, '/x'], ignoredPath: saved, error: 'Claude not found — install it or set its path in Settings' }
        : { found: true, path: '/a/claude', source: 'common', version: '2.1.0', signedIn: null, tried: [] }),
    });
    const { user } = open(client);
    await openFolds();
    await screen.findByRole('textbox', { name: 'Claude Code path' });
    await user.click((await screen.findAllByRole('button', { name: 'Details' }))[0]!); // IDX-1183 r2: the status line is behind Details
    await screen.findByText(/Claude Code 2\.1\.0 at \/a\/claude/);
    await user.type(screen.getByRole('textbox', { name: 'Claude Code path' }), '/nope/claude{Enter}');
    await waitFor(() => expect(saved).toBe('/nope/claude'));
    const status = (await screen.findAllByTestId('claude-path-status'))[0]!;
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
    expect(claudeStatusLine({ found: false, signedIn: null, tried: ['/nope/claude'], ignoredPath: '/nope/claude', error: 'Claude not found — install it or set its path in Settings' }))
      .toBe('/nope/claude is set as the path but is not an executable, so it was skipped.');
    expect(claudeStatusLine({ found: false, signedIn: null, tried: ['/nope/claude'], error: 'Claude not found — install it or set its path in Settings' }))
      .toBe(CLI_PATH.missingHere);
  });
});

describe('Settings ▸ Claude Code ▸ shell environment (Dock launch fix; Refresh tool paths and the PATH list moved to Diagnostics)', () => {
  const base = { shell: '/bin/zsh', resolvedAt: 1, imported: ['PATH'] };
  it('line wording', () => {
    expect(shellEnvLine({ ...base, source: 'login-shell', path: '/a', durationMs: 412.4, timedOut: false })).toBe('Tools PATH from your login shell (/bin/zsh, 412 ms)');
    expect(shellEnvLine({ ...base, source: 'fallback', path: '/a', durationMs: 5, timedOut: false })).toBe('Tools PATH /bin/zsh failed; using the usual install folders');
  });
});
