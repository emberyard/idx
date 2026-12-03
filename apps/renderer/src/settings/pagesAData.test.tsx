import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LABS, settingsOf, type LabFeature, type SettingsEntryId } from '#config';
import type { LabRow } from '@idx/protocol/schemas';
import { labHeld, labStaysInLabs } from '@idx/protocol/config-default-on';
import { labEntries } from './settingsIndex';
import { startLabsFeed, useLabsStore } from '../store/labs';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import type { SettingsSection } from '../store/store';
import { SettingsView } from './SettingsView';

/** IDX-1165 (wave 4, L1): the Data, Labs and About pages (and Appearance, the reference page, for help length). Every home of those entries is on its page exactly once, Labs has 11 rows, no help line runs over 80 characters. */
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const fromFeature = (f: LabFeature): LabRow => ({
  id: f.id, name: f.name, what: f.what, writes: f.writes, since: f.since, ships: f.ships,
  limited: f.limited.kind === 'projects' ? { kind: 'projects' } : { kind: 'cap', unit: f.limited.unit, default: f.limited.default, min: f.limited.min, max: f.limited.max },
  state: f.ships, projects: [], cap: null, ...(f.retired ? { retired: true } : {}),
});
const backup = { name: 'idx-20261028T000000000Z-daily-v24.db', bytes: 1_500_000, createdAt: Date.now() - 3_600_000, reason: 'daily' as const, schema: 24, usable: true };
const dbStatus = { dir: '/b', keep: 7, keepDefault: 7, keepMin: 1, keepMax: 60, shortenDays: 90, shortenDefault: 90, shortenMin: 30, shortenMax: 365, backups: [backup], asides: 0, dbBytes: 3_000_000, maintenance: null };

let stop: (() => void) | undefined;
afterEach(() => { stop?.(); stop = undefined; useLabsStore.setState({ snapshot: null, load: 'loading' }); });

function host(extra: Record<string, () => never> = {}) {
  const features = LABS.features.map(fromFeature);
  let settings: Record<string, unknown> = {};
  const client = createFakeHost({
    'db.status': () => dbStatus,
    'labs.get': () => ({ features }),
    'settings.get': () => settings as never,
    'settings.set': ((p: Record<string, unknown>) => { settings = { ...settings, ...p }; return settings; }) as never,
    'usage.status': () => ({ enabled: true, rows: 12, since: null }) as never,
    'time.status': () => ({ rows: 5, since: null }) as never,
    ...extra,
  });
  stop = startLabsFeed(client);
  return client;
}
const page = async (section: SettingsSection) => {
  const client = host();
  const r = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: section } });
  await settle();
  for (const t of document.querySelectorAll<HTMLButtonElement>('[data-advanced-toggle][aria-expanded=false]')) await act(async () => { t.click(); });
  await settle();
  return { ...r, client };
};

describe('IDX-1165 L1: Data, Labs, About', () => {
  for (const entry of ['data', 'labs', 'about', 'appearance'] as const satisfies readonly SettingsEntryId[]) {
    if (entry !== 'appearance') it(`${entry}: every home of the entry that has a control is on the page exactly once`, async () => {
      await page(entry);
      for (const { key } of settingsOf(entry)) expect(document.querySelectorAll(`[data-setting-key="${key}"]`), key).toHaveLength(1);
    });
    it(`${entry}: no row's help line is over 80 characters`, async () => {
      await page(entry);
      const long = [...document.querySelectorAll('[data-setting-help]')].map((p) => p.firstElementChild?.textContent ?? '').filter((t) => t.length > 80);
      expect(long).toEqual([]);
    });
  }

  it('IDX-1440: Labs lists every Labs switch; a switch placed on another page sits under that page with a way there (Codex: Agents and accounts)', async () => {
    const { store } = await page('labs');
    await waitFor(() => expect(document.querySelectorAll('[data-lab]').length).toBeGreaterThan(0));
    const rows = document.querySelectorAll('[data-lab]');
    const listed = [...rows].map((li) => li.getAttribute('data-lab'));
    const expected = LABS.features.filter((f) => !('retired' in f && f.retired) && !labHeld(f.id)).map((f) => f.id);
    expect([...listed].sort()).toEqual([...expected].sort());
    expect(screen.queryByText(LABS.copy.empty)).toBeNull();
    expect(labStaysInLabs('agents.codex')).toBe(false);
    expect(document.querySelector('[data-lab-home="profiles"] [data-lab="agents.codex"]')).not.toBeNull();
    expect(screen.getByRole('region', { name: LABS.copy.placedSection('Agents and accounts') })).toBeInTheDocument();
    expect(screen.getAllByText(LABS.copy.limitedNote)).toHaveLength(1);
    const groups = [...document.querySelectorAll('[data-lab-home]')].map((g) => g.getAttribute('data-lab-home'));
    expect(groups.indexOf('profiles')).toBeLessThan(groups.indexOf('data'));
    // Ticket 1383: Codex is not held any more, so Settings search finds its switch on Accounts and agents.
    expect(labEntries([{ id: 'agents.codex', name: 'Codex as an agent', state: 'off' }]).map((e) => e.page)).toEqual(['profiles']);
    for (const li of rows) {
      expect(within(li as HTMLElement).getByRole('switch')).toBeInTheDocument();
      const on = (li as HTMLElement).getAttribute('data-lab-state') !== 'off';
      expect(within(li as HTMLElement).queryByRole('button', { name: 'Limited to…' }) !== null).toBe(on);
    }
    await act(async () => { screen.getByRole('button', { name: LABS.copy.openPage('Agents and accounts') }).click(); });
    expect(store.getState().settingsSection).toBe('profiles');
  });

  it('Data: Record usage and time writes usageTracking through settings.set', async () => {
    const { client, user } = await page('data');
    const sw = await screen.findByRole('switch', { name: 'Record usage and time' });
    await waitFor(() => expect(sw).toBeEnabled());
    expect(sw).toBeChecked();
    await user.click(sw);
    await waitFor(() => expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ usageTracking: false }));
  });

  it('Data: Delete usage ledger asks first, then calls usage.reset', async () => {
    const { client, user } = await page('data');
    await user.click((await screen.findAllByRole('button', { name: 'Delete…' }))[0]!);
    expect(client.calls.some((c) => c.method === 'usage.reset')).toBe(false);
    await user.click(await screen.findByTestId('danger-confirm'));
    await waitFor(() => expect(client.calls.some((c) => c.method === 'usage.reset')).toBe(true));
  });
});

describe('ticket 1583: Data > Anonymous usage counts', () => {
  it('has one plain switch, on unless turned off, that writes usageSignals through settings.set', async () => {
    const { client, user } = await page('data');
    const sw = await screen.findByRole('switch', { name: 'Send anonymous usage counts' });
    await waitFor(() => expect(sw).toBeEnabled());
    expect(sw).toBeChecked();
    await user.click(sw);
    await waitFor(() => expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ usageSignals: false }));
  });

  it('"See exactly what is sent" shows today\'s document as formatted JSON in place, and says so when it is off', async () => {
    const doc = { v: 1, install: '3f2b8c1e-5a47-4d0e-9b6a-1c2d3e4f5a6b', day: '2026-12-01', app: '0.1.86', channel: 'stable', os: '15.4', chip: 'arm64', locale: 'en', agents: ['claude'], chats: { claude: 1 }, replies: {}, features: { files: 1 }, errors: {} };
    const { client, user } = await page('data');
    (client.handlers as Record<string, unknown>)['signals.pending'] = () => ({ on: true, doc });
    await user.click(await screen.findByTestId('signals-see'));
    const json = await screen.findByTestId('signals-json');
    expect(JSON.parse(json.textContent ?? '')).toEqual(doc);
    expect(json.textContent).toContain('\n  "day": "2026-12-01"');
    expect(client.calls.filter((c) => c.method === 'signals.pending')).toHaveLength(1);
  });
});
