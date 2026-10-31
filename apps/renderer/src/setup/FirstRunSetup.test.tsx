import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { FIRST_RUN, LABS } from '#config';
import type { LabRow } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { usePrefs } from '../theme/prefs';
import { FirstRunSetup } from './FirstRunSetup';

const feature = LABS.features.find((f) => f.id === FIRST_RUN.labId)!;
const labOn = (on: boolean): void => {
  const row = { id: feature.id, name: feature.name, what: feature.what, writes: feature.writes, since: feature.since, ships: feature.ships, limited: feature.limited, state: on ? 'on' : 'off', projects: [], cap: null } as LabRow;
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
  it('shows each CLI state, lists only ready CLIs as a default and never signs in or installs', async () => {
    const { client, user } = renderWithIdx(<FirstRunSetup />, { client: host(), state: ready });
    const dlg = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dlg).getByText(FIRST_RUN.copy.state['ok']!)).toBeTruthy());
    expect(dlg.querySelector('[data-cli="claude"]')?.getAttribute('data-state')).toBe('ok');
    expect(dlg.querySelector('[data-cli="grok"]')?.getAttribute('data-state')).toBe('missing');
    expect(within(dlg).queryByRole('radio', { name: 'Grok' })).toBeNull();
    await user.click(within(dlg).getByRole('radio', { name: 'Claude' }));
    expect(usePrefs.getState().newChatCli).toBe('claude');
    expect(client.calls.map((c) => c.method).filter((m) => !m.endsWith('.check'))).toEqual([]);
    await user.click(within(dlg).getByRole('button', { name: FIRST_RUN.copy.done }));
    expect(usePrefs.getState().firstRunSeen).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('with no CLI ready it says so, offers no default and can be skipped', async () => {
    const { user } = renderWithIdx(<FirstRunSetup />, { client: host({ claude: { found: false, tried: [] } }), state: ready });
    const dlg = await screen.findByRole('dialog');
    await waitFor(() => expect(dlg.querySelector('[data-none-ready]')).not.toBeNull());
    expect(within(dlg).queryByRole('radiogroup')).toBeNull();
    await user.click(within(dlg).getByRole('button', { name: FIRST_RUN.copy.skip }));
    expect(usePrefs.getState().firstRunSeen).toBe(true);
    expect(usePrefs.getState().newChatCli).toBe('last');
  });
  it('a signed-out CLI is shown as such and not offered', async () => {
    renderWithIdx(<FirstRunSetup />, { client: host({ claude: { found: true, version: '2.1.295', signedIn: false, tried: [] } }), state: ready });
    const dlg = await screen.findByRole('dialog');
    await waitFor(() => expect(dlg.querySelector('[data-cli="claude"]')?.getAttribute('data-state')).toBe('signed-out'));
    expect(within(dlg).queryByRole('radio', { name: 'Claude' })).toBeNull();
  });
  it('stays away when the switch is off, after it was shown, before boot, and on an existing install', () => {
    labOn(false);
    const a = renderWithIdx(<FirstRunSetup />, { client: host(), state: ready });
    expect(a.container.querySelector('[data-first-run]')).toBeNull();
    a.unmount();
    labOn(true);
    usePrefs.getState().update({ firstRunSeen: true });
    const b = renderWithIdx(<FirstRunSetup />, { client: host(), state: ready });
    expect(b.container.querySelector('[data-first-run]')).toBeNull();
    b.unmount();
    usePrefs.getState().update({ firstRunSeen: false });
    expect(renderWithIdx(<FirstRunSetup />, { client: host() }).container.querySelector('[data-first-run]')).toBeNull();
  });
});
