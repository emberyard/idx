import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { FIRST_RUN } from '#config';
import type { LabRow } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { usePrefs } from '../theme/prefs';
import { FirstRunSetup } from './FirstRunSetup';
import { getPreloadMock as pm } from '../test/preloadMock';

const labOn = (on: boolean): void => {
  const row = { id: FIRST_RUN.labId, name: 'First-run setup', what: 'w', writes: 'w', since: '0.1.60', ships: 'on', limited: { kind: 'projects' }, state: on ? 'on' : 'off', projects: [], cap: null } as LabRow;
  useLabsStore.setState({ snapshot: { features: [row] } as never, load: 'ready' });
};
const ready = { boot: { status: 'ready' as const, error: null } };
const host = (o: { claude?: unknown; grok?: unknown } = {}) => createFakeHost({
  'claude.check': () => (o.claude ?? { found: true, version: '2.1.295', signedIn: true, tried: [] }) as never,
  'gemini.check': () => ({ found: false, auth: 'none', agyFound: false, tried: [] }) as never,
  'grok.check': () => (o.grok ?? { found: false, auth: 'none', tried: [] }) as never,
  'cursor.check': () => ({ found: false, binary: 'cursor-agent', signedIn: false, tried: [] }) as never,
});

beforeEach(() => { usePrefs.getState().update({ firstRunSeen: false, newChatCli: 'last' }); labOn(true); });

describe('ticket 517: first-run setup card', () => {
  it('lists the agents that are installed, keeps the missing ones behind "Add another agent" with a copy button, and never signs in or installs', async () => {
    const { client, user } = renderWithIdx(<FirstRunSetup />, { client: host(), state: ready });
    const dlg = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dlg).getByText(FIRST_RUN.copy.state['ok']!)).toBeTruthy());
    expect(dlg.querySelector('[data-cli="claude"]')?.getAttribute('data-state')).toBe('ok');
    // IDX-1183 UX-01: an uninstalled CLI is not in the list above; it waits behind one row and says "Not installed".
    expect(dlg.querySelector('[data-cli="grok"]')).toBeNull();
    expect(dlg.querySelector('[data-install-command]')).toBeNull();
    // one ready CLI = nothing to choose
    expect(within(dlg).queryByRole('radiogroup')).toBeNull();
    // ticket 1437: the card only reads the agents' checks (no imports scan, no sign-ins list on the card any more).
    expect(client.calls.map((c) => c.method).filter((m) => !m.endsWith('.check'))).toEqual([]);
    await user.click(within(dlg).getByRole('button', { name: /^Add another agent/ }));
    expect(dlg.querySelector('[data-cli="grok"]')?.getAttribute('data-state')).toBe('missing');
    expect(dlg.querySelector('[data-cli="grok"]')).toHaveTextContent(FIRST_RUN.copy.state['missing']!);
    // ticket 925: a missing CLI shows its install command to copy (never run); Antigravity has none verified, so it gets none.
    expect(dlg.querySelector('[data-cli="grok"] [data-install-command]')).toHaveTextContent(FIRST_RUN.install.grok!);
    expect(dlg.querySelector('[data-cli="gemini"] [data-install-command]')).toHaveTextContent(FIRST_RUN.install.gemini!);
    // ticket 1553: an npm install says it needs Node.js; a curl install does not.
    expect(dlg.querySelector('[data-cli="gemini"] [data-needs-node]')).toHaveTextContent(FIRST_RUN.needsNode.gemini!);
    expect(dlg.querySelector('[data-cli="grok"] [data-needs-node]')).toBeNull();
    expect(dlg.querySelector('[data-cli="antigravity"] [data-install-command]')).toBeNull();
    expect(dlg.querySelector('[data-cli="antigravity"]')).toHaveTextContent(FIRST_RUN.copy.installYourself);
    // UX-02: the button is an icon named "Copy: <CLI>"; after the click it says "Copied" in place, no toast.
    const copyGrok = within(dlg).getByRole('button', { name: `${FIRST_RUN.copy.copy}: Grok` });
    await user.click(copyGrok);
    await waitFor(() => expect(within(dlg).getByRole('button', { name: `${FIRST_RUN.copy.copied}: Grok` })).toBeTruthy());
    expect(await navigator.clipboard.readText()).toBe(FIRST_RUN.install.grok);
    expect(screen.queryByText('Install command copied')).toBeNull();
    // ticket 925: the last step is a first project: the main button closes the card and opens the folder picker.
    expect(within(dlg).queryByRole('button', { name: 'Done' })).toBeNull();
    await user.click(within(dlg).getByRole('button', { name: FIRST_RUN.copy.openFolder }));
    expect(usePrefs.getState().firstRunSeen).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(pm().pickFolder).toHaveBeenCalledTimes(1);
  });
  it('with two ready agents it offers which one new chats start with', async () => {
    const { user } = renderWithIdx(<FirstRunSetup />, { client: host({ grok: { found: true, version: '1.0.0', auth: 'cli', tried: [] } }), state: ready });
    const dlg = await screen.findByRole('dialog');
    await user.click(await within(dlg).findByRole('radio', { name: 'Grok' }));
    expect(usePrefs.getState().newChatCli).toBe('grok');
  });
  it('with no agent ready it says so, offers no default and can be skipped', async () => {
    const { user } = renderWithIdx(<FirstRunSetup />, { client: host({ claude: { found: false, tried: [] } }), state: ready });
    const dlg = await screen.findByRole('dialog');
    await waitFor(() => expect(dlg.querySelector('[data-none-ready]')).not.toBeNull());
    expect(within(dlg).queryByRole('radiogroup')).toBeNull();
    // nothing installed: the install commands are open already (no dead end), the first one being Claude's
    expect(dlg.querySelector('[data-cli="claude"] [data-install-command]')).toHaveTextContent(FIRST_RUN.install.claude!);
    await user.click(within(dlg).getByRole('button', { name: FIRST_RUN.copy.skip }));
    expect(usePrefs.getState().firstRunSeen).toBe(true);
    expect(usePrefs.getState().newChatCli).toBe('last'); // nothing ready: nothing to choose
  });
  it('a signed-out agent is shown as such and not offered', async () => {
    renderWithIdx(<FirstRunSetup />, { client: host({ claude: { found: true, version: '2.1.295', signedIn: false, tried: [] } }), state: ready });
    const dlg = await screen.findByRole('dialog');
    await waitFor(() => expect(dlg.querySelector('[data-cli="claude"]')?.getAttribute('data-state')).toBe('signed-out'));
    expect(within(dlg).queryByRole('radio', { name: 'Claude' })).toBeNull();
    expect(dlg.querySelector('[data-cli="claude"]')).toHaveTextContent(FIRST_RUN.copy.nextStep['signed-out']!);
  });
  it('still runs when a stored switch is off, and stays away after it was shown, before boot, and on an existing install', () => {
    labOn(false);
    const a = renderWithIdx(<FirstRunSetup />, { client: host(), state: ready });
    expect(document.querySelector('[data-first-run]')).not.toBeNull();
    a.unmount();
    labOn(true);
    usePrefs.getState().update({ firstRunSeen: true });
    const b = renderWithIdx(<FirstRunSetup />, { client: host(), state: ready });
    expect(document.querySelector('[data-first-run]')).toBeNull();
    b.unmount();
    usePrefs.getState().update({ firstRunSeen: false });
    const c = renderWithIdx(<FirstRunSetup />, { client: host() });
    expect(document.querySelector('[data-first-run]')).toBeNull();
    c.unmount();
  });
});

describe('tickets 1437 + 1438: one short welcome card', () => {
  it('shows agents, one action and a link to Settings; no switch catalogue', async () => {
    const { user, store } = renderWithIdx(<FirstRunSetup />, { client: host(), state: ready });
    const dlg = await screen.findByRole('dialog');
    await waitFor(() => expect(dlg.querySelector('[data-cli="claude"]')).not.toBeNull());
    const words = (dlg.textContent ?? '').split(/\s+/).filter(Boolean).length;
    expect(words).toBeLessThan(120);
    expect(within(dlg).queryByText(/Let agents talk to/)).toBeNull();
    await user.click(within(dlg).getByRole('button', { name: FIRST_RUN.copy.moreInSettings }));
    expect(usePrefs.getState().firstRunSeen).toBe(true);
    expect(store.getState()).toMatchObject({ view: 'settings', settingsSection: 'profiles' });
  });
  it('a signed-in Codex is in Your agents', async () => {
    const client = host();
    client.handlers['codex.check'] = () => ({ found: true, binary: 'codex', version: '0.170.0', signedIn: true, tried: [] }) as never;
    renderWithIdx(<FirstRunSetup />, { client, state: ready });
    const dlg = await screen.findByRole('dialog');
    await waitFor(() => expect(dlg.querySelector('[data-cli="codex"]')?.getAttribute('data-state')).toBe('ok'));
  });
  it('two ready agents on a fresh install: no Last used; the first ready one is chosen and kept', async () => {
    const { user } = renderWithIdx(<FirstRunSetup />, { client: host({ grok: { found: true, version: '1.0.0', auth: 'cli', tried: [] } }), state: ready });
    const dlg = await screen.findByRole('dialog');
    const claude = await within(dlg).findByRole('radio', { name: 'Claude' });
    expect(within(dlg).queryByRole('radio', { name: FIRST_RUN.copy.lastUsed })).toBeNull();
    expect(claude).toHaveAttribute('aria-checked', 'true');
    await user.click(within(dlg).getByRole('button', { name: FIRST_RUN.copy.skip }));
    expect(usePrefs.getState().newChatCli).toBe('claude');
  });
});
