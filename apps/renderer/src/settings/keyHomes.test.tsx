import { act, screen, waitFor, within } from '@testing-library/react';
import { HostSettings } from '@idx/protocol/schemas';
import { describe, expect, it } from 'vitest';
import { SETTING_HOMES } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { preload } from '../host/preload';
import type { SettingsSection } from '../store/store';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { ProjectsPage } from '../projects/ProjectsPage';
import { SettingsView } from './SettingsView';
import { useLabsStore } from '../store/labs';
import { CLI_BRIDGE } from '#config';

/**
 * IDX-1165 (wave 4, section 8): every stored key has exactly ONE home, and is reachable from exactly one place in the interface.
 *
 * The reachability check is a RATCHET. `UNCONVERTED` lists the keys whose row is still drawn by a page's own code (no `data-setting-key` yet): today's
 * exceptions after lane L0, which converted only Appearance. Lanes L1 and L2 convert pages and delete their keys from this list; a key listed here that
 * becomes reachable fails the test (so the list can only shrink), and a key that is not listed must be reachable exactly once, in its own entry.
 */
const PAGES: SettingsSection[] = ['general', 'notifications', 'appearance', 'shortcuts', 'profiles', 'connections', 'phone', 'rules', 'permissions', 'data', 'mac', 'diagnostics', 'about'];
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });

const UNCONVERTED: readonly string[] = [
  // Wave 6 lane C1 draws the Codex card (its path) and deletes this line. `codexEnabled` is retired: the one switch is Settings > Labs > Codex as an agent (IDX-1167).
  'codexPath',
];

/** The verdict of each of the 253 options of the wave 4 spec, section 2 (S stays, M moves, O moves out to a place, R removed), by row number. */
const OPTION_VERDICTS =
  'SSMMMMSSSSSSMMMSSSSMSSSSMMSOSSSSSSSSSSMMMMMMMMMMMMMMMMMMMMMM'
  + 'MRMMSSSSSSSSSSSRSRROMMMMRRRRRRRRRMMRMSSSSSSSMSSSSSSSSSSSSSSS'
  + 'SSSSSSRSSSSSSSSSSSSSSOOOOOOOMMMOSSSSSMMMMSSSSSSSSSMMMMMMMSSS'
  + 'SSSMMMMMMMMMSSSSSSMSSSSSSSOSSMSSMSSSSSRSSSRMSSSSMOMROMSSSRSO'
  + 'OOOOORSSSSSSS';

const rendered = async () => {
  // The Quick entry key is drawn only where there is an app window that can register it.
  Object.assign(preload(), { quickEntry: { keyState: async () => null, onKeyState: () => () => {} } });
  const found = new Map<string, { page: string; n: number }[]>();
  for (const page of PAGES) {
    // Connections shows the CLI bridge switches only while its lab is on, so the check renders it on.
    useLabsStore.setState({ snapshot: { features: [{ id: CLI_BRIDGE.labId, name: CLI_BRIDGE.copy.section, what: '', writes: '', since: '0.1.73', ships: 'off', limited: { kind: 'projects' }, state: 'on', projects: [], cap: null }] } as never, load: 'ready' });
    const group = (id: string, setting: string) => ({ id, setting, label: id, help: 'h', on: false, isDefault: true });
    const client = createFakeHost({
      // IDX-1763: the Model row (which Ollama model writes chat titles) shows only while the engine is the local one.
      'settings.get': () => ({ smartTitles: 'local' }) as never,
      'mcp.status': () => ({ sessionId: null, servers: [] }),
      // The "always ask" list is drawn only once the person has one.
      'approvals.log': () => ({ entries: [], alwaysAsk: ['r1'] }) as never,
      // Accounts & CLIs shows "Reset saved keys" only when the secret store is sealed or unusable.
      'secrets.status': () => ({ state: 'unavailable', message: 'No keychain', sealed: true, keyRequested: false }) as never,
      'mcp.state': () => ({ on: true, readTools: true, writeSettings: false, readChats: false, command: 'claude mcp add x', tools: [], later: [], allowed: [], changes: [],
        groups: [group('read', 'mcpReadTools'), group('chatText', 'mcpReadChats'), group('settings', 'mcpWriteSettings'), group('chats', 'mcpControlChats'), group('dangerous', 'mcpDangerous'), group('memory', 'mcpProposeMemory'), group('orchestrate', 'mcpOrchestrate')] }) as never,
    });
    const r = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: page, projects: { p1: makeProject({ id: 'p1', name: 'demo' }) } } });
    await settle();
    // IDX-1680: rows sit in closed Advanced folds (some hold more folds) and in list rows that show one list at a time: open every fold, then each list in turn.
    for (let round = 0; round < 4; round++) {
      const closed = [...document.querySelectorAll<HTMLButtonElement>('[data-advanced-toggle][aria-expanded=false], [data-cli-access-toggle][aria-expanded=false]')];
      if (closed.length === 0) break;
      for (const t of closed) await act(async () => { t.click(); });
      await settle();
    }
    const counts = new Map<string, number>();
    const snap = () => {
      const now = new Map<string, number>();
      for (const el of document.querySelectorAll<HTMLElement>('[data-setting-key]')) now.set(el.dataset.settingKey!, (now.get(el.dataset.settingKey!) ?? 0) + 1);
      for (const [k, n] of now) counts.set(k, Math.max(counts.get(k) ?? 0, n));
    };
    snap();
    for (const name of [...document.querySelectorAll<HTMLElement>('[data-list-toggle]')].map((b) => b.dataset.listToggle!)) {
      const btn = document.querySelector<HTMLButtonElement>(`[data-list-toggle="${name}"]`);
      if (!btn) continue;
      if (btn.getAttribute('aria-expanded') !== 'true') await act(async () => { btn.click(); });
      await settle();
      snap();
    }
    for (const [k, n] of counts) found.set(k, [...(found.get(k) ?? []), { page, n }]);
    r.unmount();
  }
  return found;
};

describe('IDX-1165: every key has one home', () => {
  it('every key of HostSettings and of DEFAULT_PREFS has a record, and a record is only ever for a real key, a nested row, a pseudo key or an action', () => {
    const keys = [...Object.keys(HostSettings.shape), ...Object.keys(DEFAULT_PREFS)];
    expect(new Set(keys).size).toBe(keys.length); // one name never lives in both stores
    for (const k of keys) expect(Object.hasOwn(SETTING_HOMES, k), k).toBe(true);
    for (const k of Object.keys(SETTING_HOMES)) {
      const root = k.split('.')[0]!;
      expect(keys.includes(k) || (k.includes('.') && keys.includes(root)) || k === 'theme' || k === 'mutedShortcuts' || k.startsWith('action:') || k.startsWith('observer.'), k).toBe(true);
    }
  });
  it('the option counts of section 2 hold: 253 options, 141 stay, 73 move, 19 move out, 20 are removed', () => {
    const count = (v: string) => [...OPTION_VERDICTS].filter((x) => x === v).length;
    expect(OPTION_VERDICTS).toHaveLength(253);
    expect([count('S'), count('M'), count('O'), count('R')]).toEqual([141, 73, 19, 20]);
  });
});

describe('IDX-1165: every key is reachable from exactly one place (ratchet)', () => {
  it('a setting row carries its key once, on its own entry; the unconverted list only shrinks', async () => {
    // A window that chose its own size shows the "use the size above here too" row; a site the person chose shows the sites list.
    usePrefs.getState().update({ displaySizeByWindow: { [preload().windowId]: 'large' }, linkSites: { 'example.com': 'browser' } });
    const found = await rendered();
    const settings = Object.entries(SETTING_HOMES).flatMap(([k, h]) => (h.kind === 'setting' ? [[k, h] as const] : []));
    const problems: string[] = [];
    for (const [key, home] of settings) {
      const at = found.get(key) ?? [];
      const listed = UNCONVERTED.includes(key);
      if (at.length === 0) { if (!listed) problems.push(`${key} has no row and is not in UNCONVERTED`); continue; }
      if (listed) problems.push(`${key} is reachable now: delete it from UNCONVERTED`);
      if (at.length > 1 || at[0]!.n > 1) problems.push(`${key} is rendered more than once (${JSON.stringify(at)})`);
      else if (at[0]!.page !== home.entry) problems.push(`${key} is on ${at[0]!.page}, its home is ${home.entry}`);
    }
    for (const k of UNCONVERTED) if (SETTING_HOMES[k]?.kind !== 'setting') problems.push(`${k} is in UNCONVERTED but is not a setting home`);
    expect(problems).toEqual([]);
    usePrefs.getState().update({ displaySizeByWindow: {}, linkSites: {} });
  }, 90_000);
  it('a place, a state and a retired key render no control in Settings', async () => {
    const found = await rendered();
    for (const [key, home] of Object.entries(SETTING_HOMES)) if (home.kind !== 'setting') expect(found.has(key), key).toBe(false);
  }, 90_000);
});

describe('IDX-1165 (lane L4): autoContinueByProject is reachable from exactly one place, the Projects row menu', () => {
  const state = { recentLoad: { status: 'ready' as const, error: null }, projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx' }) } };
  it('its home is the project menu, and the menu has the three choices once', async () => {
    expect(SETTING_HOMES.autoContinueByProject).toMatchObject({ kind: 'place', place: 'project-menu' });
    const { user } = renderWithIdx(<ProjectsPage />, { state });
    await user.click(await screen.findByRole('button', { name: 'Project actions: idx' }));
    await user.click(await screen.findByRole('menuitem', { name: /^After a restart/ }));
    for (const name of [/Follow the setting/, /Continue where it stopped/, /Don't continue/]) expect(await screen.findAllByRole('menuitemcheckbox', { name })).toHaveLength(1);
  });
  it('each choice makes the same settings.set call, with the same value, as the old General row: Continue = true, Don\'t = false, Follow removes the key', async () => {
    let stored: Record<string, boolean> = { other: true };
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 0, autoContinueByProject: stored }) as never, 'settings.set': (p: { autoContinueByProject?: Record<string, boolean> }) => { stored = p.autoContinueByProject ?? stored; return { sandboxCleanupDays: 0 } as never; } } as never);
    const { user } = renderWithIdx(<ProjectsPage />, { state, client });
    const choose = async (name: RegExp) => {
      await user.click(await screen.findByRole('button', { name: 'Project actions: idx' }));
      await user.click(await screen.findByRole('menuitem', { name: /^After a restart/ }));
      await user.click(await screen.findByRole('menuitemcheckbox', { name }));
    };
    const lastSet = () => client.calls.filter((c) => c.method === 'settings.set').at(-1)?.params;
    await choose(/Continue where it stopped/);
    await waitFor(() => expect(lastSet()).toEqual({ autoContinueByProject: { other: true, p1: true } }));
    await choose(/Don't continue/);
    await waitFor(() => expect(lastSet()).toEqual({ autoContinueByProject: { other: true, p1: false } }));
    await choose(/Follow the setting/);
    await waitFor(() => expect(lastSet()).toEqual({ autoContinueByProject: { other: true } })); // {} = Follow: the key is removed, never written as a value
    expect(within(document.body).queryAllByText(/After a restart/).length).toBeLessThanOrEqual(1);
  });
});
