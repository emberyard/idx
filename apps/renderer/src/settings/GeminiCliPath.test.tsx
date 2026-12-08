import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { GeminiCheck } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { openFolds } from '../test/openFolds';
import { SettingsView } from './SettingsView';

describe('Settings ▸ Gemini CLI path (Gemini parity)', () => {
  it('shows what will run; Detect saves what is found as geminiPath and re-checks', async () => {
    let saved = '';
    const client = createFakeHost({
      'settings.get': () => ({ sandboxCleanupDays: 14, geminiPath: saved }),
      'settings.set': (p) => { saved = p.geminiPath ?? saved; return { sandboxCleanupDays: 14, geminiPath: saved }; },
      'gemini.check': (p): GeminiCheck => (p.ignoreSetting || !saved
        ? { found: true, path: '/opt/homebrew/bin/gemini', source: 'login-shell', version: '0.63.0', auth: 'google-login', agyFound: false, tried: [] }
        : { found: true, path: saved, source: 'setting', version: '0.63.0', auth: 'google-login', agyFound: false, tried: [] }),
    });
    const { user } = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles' } });
    await openFolds();
    await screen.findByRole('textbox', { name: 'Gemini CLI path' });
    await user.click((await screen.findAllByRole('button', { name: 'Details' }))[0]!); // IDX-1183 r2: the status line is behind Details
    expect(await screen.findByText(/Gemini CLI 0\.63\.0 at \/opt\/homebrew\/bin\/gemini \(from your shell PATH\) · Google sign-in/)).toBeInTheDocument();
    const field = screen.getByRole('textbox', { name: 'Gemini CLI path' });
    await user.click(screen.getByRole('button', { name: 'Gemini agent: more' }));
    await user.click(await screen.findByRole('menuitem', { name: /^Detect/ }));
    await waitFor(() => expect(saved).toBe('/opt/homebrew/bin/gemini'));
    await waitFor(() => expect(field).toHaveValue('/opt/homebrew/bin/gemini'));
    expect(await screen.findByText(/\(from this setting\)/)).toBeInTheDocument();
  });
});
