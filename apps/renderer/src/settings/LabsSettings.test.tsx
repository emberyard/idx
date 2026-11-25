import { act, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUTO_PARK, CLI_BRIDGE, DAY_MS, LABS, ROLLBACK, type LabFeature } from '#config';
import { makeSession } from '../test/fixtures';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import type { LabRow, LabsSnapshot } from '@idx/protocol/schemas';
import { methods } from '@idx/protocol/schemas';
import { createFakeHost, type FakeHost } from '../test/fakeHost';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { labs, startLabsFeed, useLab, useLabsStore } from '../store/labs';
import { ToastViewport } from '../ui';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';
import { afterEach as afterEachLayout, beforeEach as beforeEachLayout } from 'vitest';
import { setSimplerForTest } from '../store/labs';

// ticket 737: these tests cover the old layout (Labs ▸ Simpler layout Off); the Simpler layout has its own tests.
beforeEachLayout(() => setSimplerForTest(false));
afterEachLayout(() => setSimplerForTest(null));

const fromFeature = (f: LabFeature): LabRow => ({
  id: f.id, name: f.name, what: f.what, writes: f.writes, since: f.since, ships: f.ships,
  limited: f.limited.kind === 'projects' ? { kind: 'projects' } : { kind: 'cap', unit: f.limited.unit, default: f.limited.default, min: f.limited.min, max: f.limited.max },
  state: f.ships, projects: [], cap: null,
});

const row = (over: Partial<LabRow> = {}): LabRow => ({
  id: 'test.fixture', name: 'Test switch', what: 'Does nothing.', writes: 'Nothing.', since: '0.1.56', ships: 'off',
  limited: { kind: 'projects' }, state: 'off', projects: [], cap: null, ...over,
});

/** A fake host that keeps the switches like LabsService does, running the REAL protocol schemas on every call. */
function labsHost(initial: LabRow[]): FakeHost {
  let snap: LabsSnapshot = { features: initial };
  const host = createFakeHost({
    'labs.get': () => structuredClone(snap),
    'labs.set': (p) => {
      const q = methods['labs.set'].params.parse(p);
      snap = { features: snap.features.map((f) => (f.id === q.id ? { ...f, ...(q.state ? { state: q.state } : {}), ...(q.projects ? { projects: q.projects } : {}), ...(q.cap !== undefined ? { cap: q.cap } : {}) } : f)) };
      const out = structuredClone(snap);
      queueMicrotask(() => host.emit('labs.changed', structuredClone(snap)));
      return out;
    },
  });
  return host;
}

const ui = <><SettingsNav /><SettingsView /><ToastViewport /></>;
let stop: (() => void) | undefined;
afterEach(() => { stop?.(); stop = undefined; useLabsStore.setState({ snapshot: null, load: 'loading' }); });

describe('Settings ▸ Labs (IDX-708)', () => {
  it('is in the Settings list and says plainly when no feature is registered', async () => {
    const client = labsHost([]);
    stop = startLabsFeed(client);
    renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'labs' } });
    expect(screen.getByRole('heading', { level: 1, name: LABS.section })).toBeInTheDocument();
    expect(await screen.findByText(LABS.copy.empty)).toBeInTheDocument();
    expect(screen.getByText(LABS.copy.intro)).toBeInTheDocument();
  });

  it('IDX-785 S4, IDX-1441: a Labs path opens the page that exists (Trust and permissions, and Diagnostics under About and updates)', async () => {
    // No registered lab names a Settings path today, so the row says so itself.
    const base = fromFeature(LABS.features.find((f) => !f.retired && f.id !== CLI_BRIDGE.labId)!);
    const client = labsHost([{ ...base, id: 'test.links', what: 'Moved to Settings > Trust and permissions > Answer for me. A note stays in Settings > About and updates > Diagnostics.' }]);
    stop = startLabsFeed(client);
    const { user, store } = renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'labs' } });
    for (const more of await screen.findAllByRole('button', { name: 'More' })) await user.click(more); // the words with the links sit behind More
    const trust = await screen.findByRole('button', { name: 'Settings > Trust and permissions' });
    const diagnostics = screen.getAllByRole('button', { name: 'Settings > About and updates > Diagnostics' });
    expect(diagnostics.length).toBeGreaterThan(0);
    expect(screen.queryByText(/Trust & permissions/)).toBeNull();
    expect(screen.queryByText(/Diagnostics > Supervisor/)).toBeNull();
    await user.click(diagnostics[0]!);
    expect(store.getState().settingsSection).toBe('diagnostics');
    store.setState({ settingsSection: 'labs' });
    await waitFor(() => expect(document.querySelector('[data-lab]')).not.toBeNull());
    for (const more of await screen.findAllByRole('button', { name: 'More' })) await user.click(more);
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Settings > Trust and permissions' }).length).toBeGreaterThan(0));
    await user.click(screen.getAllByRole('button', { name: 'Settings > Trust and permissions' })[0]!);
    expect(store.getState().settingsSection).toBe('permissions');
    expect(trust).toBeTruthy();
  });

  it('a row shows what it writes and since when; Off / Limited / On goes to the host and the answer comes back', async () => {
    const client = labsHost([row()]);
    stop = startLabsFeed(client);
    const { user } = renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'labs', projects: { p1: { id: 'p1', name: 'Alpha', path: '/a', kind: 'repo', createdAt: 1, lastOpenedAt: 1, pinned: false, archived: false } as never } } });
    const item = await screen.findByText('Test switch');
    const li = item.closest('li')!;
    // Limited is explained once, at the top; no Since / Ships lines; what it writes sits behind More.
    expect(screen.getByText(LABS.copy.limitedNote)).toBeInTheDocument();
    expect(within(li).queryByText(/Since 0\.1\.56/)).toBeNull();
    expect(within(li).queryByText('Nothing.')).toBeNull();
    await user.click(within(li).getByRole('button', { name: 'More' }));
    expect(within(li).getByText(/Nothing\./)).toBeInTheDocument();
    expect(within(li).queryByRole('button', { name: 'Limited to…' })).toBeNull();
    await user.click(within(li).getByRole('switch'));
    await waitFor(() => expect(li).toHaveAttribute('data-lab-state', 'on'));
    await user.click(within(li).getByRole('button', { name: 'Limited to…' }));
    await waitFor(() => expect(li).toHaveAttribute('data-lab-state', 'limited'));
    expect(client.calls.filter((c) => c.method === 'labs.set').at(-1)?.params).toEqual({ id: 'test.fixture', state: 'limited' });
    expect(screen.getByText(LABS.copy.limitedProjectsNone)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Alpha' }));
    await waitFor(() => expect(labs.allows('test.fixture', { projectId: 'p1' })).toBe(true));
    expect(labs.allows('test.fixture', { projectId: 'p2' })).toBe(false);
  });

  it('useLab follows a change made in ANOTHER window (labs.changed), with no reload', async () => {
    const client = labsHost([row()]);
    stop = startLabsFeed(client);
    const { result } = renderHook(() => useLab('test.fixture'));
    await waitFor(() => expect(useLabsStore.getState().load).toBe('ready'));
    expect(result.current.state).toBe('off');
    act(() => client.emit('labs.changed', { features: [row({ state: 'on' })] }));
    expect(result.current.state).toBe('on');
    expect(result.current.allows()).toBe(true);
    expect(labs.get('test.fixture')).toBe('on');
    expect(labs.get('unknown')).toBe('off');
  });

  it('until the host answers, or when it cannot, every feature reads Off', async () => {
    expect(labs.get('test.fixture')).toBe('off');
    const client = createFakeHost({ 'labs.get': () => { throw new Error('down'); } });
    stop = startLabsFeed(client);
    await waitFor(() => expect(useLabsStore.getState().load).toBe('unreachable'));
    expect(labs.allows('test.fixture', { projectId: 'p' })).toBe(false);
  });
});

describe('Settings ▸ About ▸ Install previous version (IDX-708)', () => {
  const ready = (over: object = {}) => ({
    state: 'ready' as const, current: '0.1.56', currentSchema: 29, targetSchema: 28, viaUpdater: true,
    target: { version: '0.1.55', tag: 'v0.1.55', date: '2026-10-28', downloadBase: 'http://x/', zipUrl: 'http://x/a.zip', dmgUrl: 'http://x/a.dmg' },
    restore: { kind: 'required' as const, backup: { name: 'idx-20261028T100000000Z-pre-migration-v28.db', createdAt: 1_000, schema: 28 } },
    ...over,
  });
  const about = { state: { view: 'settings' as const, settingsSection: 'about' as const } };

  it('the confirm says the backup is put back and lists what is lost; Cancel changes nothing', async () => {
    vi.mocked(pm().rollback.info).mockResolvedValue(ready());
    const client = createFakeHost({ 'rollback.losses': () => ({ chatsStarted: 2, chatsWithNewMessages: 1, titles: ['Fix login', 'Plan W2', 'Old chat'] }) });
    const { user } = renderWithIdx(ui, { ...about, client });
    await user.click(await screen.findByRole('button', { name: ROLLBACK.copy.button('0.1.55') }));
    const dialog = await screen.findByRole('dialog', { name: ROLLBACK.copy.title('0.1.55') });
    expect(within(dialog).getByText(ROLLBACK.copy.lostChats(2))).toBeInTheDocument();
    expect(within(dialog).getByText(ROLLBACK.copy.lostMessages(1))).toBeInTheDocument();
    expect(within(dialog).getByText('Fix login')).toBeInTheDocument();
    expect(client.calls.find((c) => c.method === 'rollback.losses')?.params).toEqual({ since: 1_000 });
    expect(dialog).toHaveAttribute('data-severity', 'danger');
    await user.click(within(dialog).getByRole('button', { name: ROLLBACK.copy.cancel }));
    expect(pm().rollback.install).not.toHaveBeenCalled();
  });

  it('confirming installs through main; a failed updater shows the DMG and guided restore', async () => {
    vi.mocked(pm().rollback.info).mockResolvedValue(ready());
    vi.mocked(pm().rollback.install).mockResolvedValue({ ok: false, fallback: true, message: ROLLBACK.copy.updaterFailed('boom') });
    const { user } = renderWithIdx(ui, { ...about, client: createFakeHost() });
    await user.click(await screen.findByRole('button', { name: ROLLBACK.copy.button('0.1.55') }));
    await user.click(await screen.findByTestId('rollback-confirm-button'));
    await waitFor(() => expect(pm().rollback.install).toHaveBeenCalledWith('0.1.55'));
    const fb = await screen.findByTestId('rollback-fallback');
    expect(within(fb).getByText(ROLLBACK.copy.updaterFailed('boom'))).toBeInTheDocument();
    await user.click(within(fb).getByRole('button', { name: ROLLBACK.copy.dmgButton('0.1.55') }));
    expect(pm().rollback.openDmg).toHaveBeenCalledWith('0.1.55');
    await user.click(within(fb).getByRole('button', { name: ROLLBACK.copy.fallbackRestore }));
    expect(pm().rollback.restoreAndQuit).toHaveBeenCalledWith('0.1.55');
  });

  it('no backup the older version can open = the button is off and the row says why', async () => {
    vi.mocked(pm().rollback.info).mockResolvedValue(ready({ restore: { kind: 'no-backup' } }));
    renderWithIdx(ui, { ...about, client: createFakeHost() });
    expect(await screen.findByRole('button', { name: ROLLBACK.copy.button('0.1.55') })).toBeDisabled();
    expect(screen.getByTestId('rollback-description')).toHaveTextContent(ROLLBACK.copy.noBackupShort('0.1.55'));
  });

  it('same data format: no restore, nothing listed as lost', async () => {
    vi.mocked(pm().rollback.info).mockResolvedValue(ready({ restore: { kind: 'none' }, targetSchema: 29 }));
    const { user } = renderWithIdx(ui, { ...about, client: createFakeHost() });
    await user.click(await screen.findByRole('button', { name: ROLLBACK.copy.button('0.1.55') }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(ROLLBACK.copy.noRestore('0.1.55'))).toBeInTheDocument();
    expect(within(dialog).queryByTestId('rollback-losses')).toBeNull();
  });

  it('ticket 705 Auto-park: the row previews what it would park, and the first move off Off asks with the list first', async () => {
    const client = labsHost([row({ id: AUTO_PARK.labId, name: 'Auto-park old chats' })]);
    stop = startLabsFeed(client);
    const old = Date.now() - (AUTO_PARK.idleDays + 1) * DAY_MS;
    const { user } = renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'data', sessions: {
      a: makeSession({ id: 'a', title: 'Old chat', lastEventAt: old, lastActivityAt: old }),
      b: makeSession({ id: 'b', title: 'Fresh chat', lastEventAt: Date.now(), lastActivityAt: Date.now() }),
    } } });
    expect(await screen.findByText(new RegExp(AUTO_PARK.copy.previewLine(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Auto-park old chats' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText(AUTO_PARK.copy.preview(1))).toBeInTheDocument();
    expect(within(dlg).getByText(/Old chat/)).toBeInTheDocument();
    expect(client.calls.some((c) => c.method === 'labs.set')).toBe(false);
    await user.click(within(dlg).getByRole('button', { name: AUTO_PARK.copy.confirm }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'labs.set')?.params).toEqual({ id: AUTO_PARK.labId, state: 'on' }));
    expect(usePrefs.getState().autoParkConfirmed).toBe(true);
    usePrefs.setState({ ...DEFAULT_PREFS });
  });
});
