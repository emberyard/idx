import { act, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AGY_CHAT, DATA_REMOVAL, HEALTH, PHONE_REMOTE, ROLLBACK, SEARCH } from '#config';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { DB_RECOVERY } from '@idx/protocol/config-db-safety';
import type { PhonePairing, PhoneRemoteStatus } from '@idx/protocol/schemas';
import type { AccountStatus, ClaudeCheck, McpServer, SearchIndexStatus } from '../host/rpc';
import { useSignIn } from '../accounts/signin';
import { IdxProvider } from '../store/context';
import { createIdxStore } from '../store/store';
import { createFakeHost, type FakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { useToasts } from '../ui';
import { AccountList, AccountsController, AgyBusinessToggle } from './Accounts';
import { BackupRetention, BackupsSection } from './BackupsCard';
import { CLAUDE_SPEC } from './ClaudeCodePath';
import { CliPathLine, useCliPath } from './CliPathField';
import { ChatCopies } from './CopiesCard';
import { EmailRows, EmailSendingRows } from './EmailRows';
import { JiraCard } from './JiraCard';
import { LogHealth } from './LogHealth';
import { McpServers } from './McpServers';
import { PhoneAlertRows } from './PhoneAlerts';
import { PhoneSettings } from './PhoneSettings';
import { PreviousVersion } from './PreviousVersion';
import { RunningNow } from './RunningNow';
import { SearchIndexRow } from './SearchIndexCard';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';
import { useSettingsSearch } from './searchStore';
import { SpendRows } from './SpendSettings';
import { SupervisorCard } from './SupervisorCard';
import { findTarget, focusRevealed, useSettingReveal } from './reveal';
import { HostSettingsProvider, SwitchRow } from './row';
import { JIRA_LINKS } from '@idx/protocol/config-jira';
import { useLabsStore } from '../store/labs';

const NotificationsEmail = () => <HostSettingsProvider><EmailRows /><EmailSendingRows /></HostSettingsProvider>;

function hold<T>() {
  let release!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { release = res; reject = rej; });
  return { promise, release, reject };
}

afterEach(() => {
  vi.useRealTimers();
  useToasts.setState({ items: [] });
  useSettingsSearch.getState().clear();
  useSettingReveal.setState({ target: null });
  useSignIn.setState({ byAccount: {} });
  useLabsStore.setState({ snapshot: null, load: 'loading' });
});

describe('IDX-1196 nested host writes', () => {
  it('a second sender typed while the first save is in flight keeps both addresses', async () => {
    let stored: Record<string, unknown> = { sandboxCleanupDays: 0 };
    const pending: Array<{ p: Record<string, unknown>; release: (v: unknown) => void }> = [];
    const client = createFakeHost({
      'settings.get': () => stored,
      'settings.set': (p: Record<string, unknown>) => new Promise((release) => { pending.push({ p, release }); }),
    } as never);
    const { user } = renderWithIdx(<NotificationsEmail />, { client });
    const alerts = await screen.findByTestId('email-sender-alerts');
    await user.type(alerts, 'Ops <ops@example.com>');
    await user.tab();
    await waitFor(() => expect(pending).toHaveLength(1));
    expect(pending[0]!.p).toEqual({ emailSenders: { alerts: 'Ops <ops@example.com>' } });
    await user.type(screen.getByTestId('email-sender-activity'), 'News <news@example.com>');
    await user.tab();
    expect(pending).toHaveLength(1);
    stored = { ...stored, ...pending[0]!.p };
    await act(async () => { pending[0]!.release(stored); });
    await waitFor(() => expect(pending).toHaveLength(2));
    expect(pending[1]!.p).toEqual({ emailSenders: { alerts: 'Ops <ops@example.com>', activity: 'News <news@example.com>' } });
  });

  it('a failed reset says so and leaves the switch as it was', async () => {
    const client = createFakeHost({
      // notifyFinished defaults on (IDX-1593), so the saved value is off: the row shows Reset.
      'settings.get': () => ({ sandboxCleanupDays: 0, notifyFinished: false }),
      'settings.reset': () => { throw new Error('nope'); },
    } as never);
    const { user } = renderWithIdx(<HostSettingsProvider><SwitchRow k="notifyFinished" /></HostSettingsProvider>, { client });
    const sw = screen.getByRole('switch', { name: 'Notify when a chat finishes' });
    await waitFor(() => expect(sw).toBeEnabled());
    await user.click(screen.getByTestId('setting-reset'));
    await waitFor(() => expect(useToasts.getState().items.map((t) => t.title)).toContain("Setting wasn't reset"));
    expect(useToasts.getState().items.map((t) => t.title)).not.toContain('Reset Notify when a chat finishes');
    expect(sw).not.toBeChecked();
  });
});

describe('IDX-1196 segmented control before settings load', () => {
  it('arrow keys do not save a choice while the host record is still loading', async () => {
    const client = createFakeHost({ 'settings.get': () => new Promise(() => undefined) });
    const { user } = renderWithIdx(<HostSettingsProvider><SpendRows /></HostSettingsProvider>, { client });
    const tell = await screen.findByRole('radio', { name: 'Tell me' });
    expect(tell).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('radio', { name: 'Stop new API-key chats' })).toHaveAttribute('aria-disabled', 'true');
    tell.focus();
    await user.keyboard('{ArrowRight}');
    expect(client.calls.filter((c) => c.method === 'settings.set')).toEqual([]);
  });
});

describe('IDX-1196 phone status and pairing', () => {
  const base = (over: Partial<PhoneRemoteStatus> = {}): PhoneRemoteStatus => ({
    enabled: false, lan: false, port: PHONE_REMOTE.defaultPort, listening: 'off', lanUrls: [],
    tailscale: { installed: false, running: false, serveCommand: 'tailscale serve' },
    devices: [], ...over,
  });
  const phone = { id: 'd1', name: 'iPhone', pairedAt: 1, connected: 1 };

  it('a phone.changed that arrives before phone.status is not wiped by the late status', async () => {
    const gate = hold<PhoneRemoteStatus>();
    const client = createFakeHost({ 'phone.status': () => gate.promise });
    renderWithIdx(<PhoneSettings />, { client });
    // A bare "iPhone" name reads as an older pairing on dev; a named phone shows its own name.
    act(() => { client.emit('phone.changed', base({ enabled: true, listening: 'loopback', devices: [{ ...phone, name: 'Work phone' }] })); });
    expect(await screen.findByText('Work phone')).toBeInTheDocument();
    await act(async () => { gate.release(base()); });
    expect(screen.getByText('Work phone')).toBeInTheDocument();
    expect(screen.queryByText(PHONE_REMOTE.copy.noDevices)).toBeNull();
  });

  it('an older pairing code does not replace the one from the later click', async () => {
    const gates: Array<(v: PhonePairing) => void> = [];
    const client = createFakeHost({
      'phone.status': () => base({ enabled: true, lan: true, listening: 'lan', lanUrls: ['http://127.0.0.1:9'] }),
      'phone.startPairing': () => new Promise<PhonePairing>((release) => { gates.push(release); }),
    });
    const { user } = renderWithIdx(<PhoneSettings />, { client });
    const button = await screen.findByTestId('phone-pair-lan');
    // ticket 1362: with no phone seen yet the page asks for a code on its own first, so the two clicks are calls 2 and 3.
    await waitFor(() => expect(gates).toHaveLength(1));
    await user.click(button);
    await user.click(button);
    await waitFor(() => expect(gates).toHaveLength(3));
    const code = (text: string) => ({ code: text, url: 'https://phone.example/p', expiresAt: Date.now() + 600_000, qr: [[true]] });
    await act(async () => { gates[2]!(code('BBBBBBBB')); });
    await user.click(await screen.findByTestId('phone-cant-scan')); // ticket 1362: the typed code sits behind "Can't scan?"
    expect(await screen.findByTestId('phone-pair-code')).toHaveTextContent('BBBB BBBB');
    await act(async () => { gates[1]!(code('AAAAAAAA')); gates[0]!(code('CCCCCCCC')); });
    expect(screen.getByTestId('phone-pair-code')).toHaveTextContent('BBBB BBBB');
  });

  it('phone alerts keep a device that arrived before the status call', async () => {
    const gate = hold<PhoneRemoteStatus>();
    const alerts = { subscribed: true, channels: ['webpush' as const], enabled: true, kinds: { approval: true, finished: true, failed: true, stopped: true, supervisor: true, limit: true, bypass: true }, custom: false };
    const client = createFakeHost({ 'phone.status': () => gate.promise });
    renderWithIdx(<PhoneAlertRows />, { client });
    act(() => { client.emit('phone.changed', base({ enabled: true, devices: [{ ...phone, alerts }] })); });
    expect(await screen.findByText('iPhone')).toBeInTheDocument();
    await act(async () => { gate.release(base()); });
    expect(screen.getByText('iPhone')).toBeInTheDocument();
    expect(screen.queryByTestId('phone-alerts-none')).toBeNull();
  });
});

describe('IDX-1196 log health', () => {
  const C = HEALTH.copy;
  const NOW = 1_700_000_000_000;
  const hour = {
    window: 'hour' as const, now: NOW,
    groups: [{ level: 'warn' as const, message: 'files watcher failed: EMFILE', count: 687, firstTs: NOW - 50 * 60_000, lastTs: NOW - 60_000, explanation: 'The Mac ran out of open-file slots.' }],
  };

  it('shows ages from the host clock, not the raw timestamps', async () => {
    renderWithIdx(<LogHealth />, { client: createFakeHost({ 'health.summary': () => hour }) });
    expect(await screen.findByText(/first 50m ago/)).toBeInTheDocument();
    expect(screen.getByText(/last 1m ago/)).toBeInTheDocument();
  });

  it('hides the previous window while the next one is loading, and shows an error instead of the empty line', async () => {
    const day = hold<typeof hour>();
    const client = createFakeHost({
      'health.summary': (p: { window: string }) => (p.window === 'day' ? day.promise : hour),
    });
    const { user } = renderWithIdx(<LogHealth />, { client });
    expect(await screen.findByText('files watcher failed: EMFILE')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: C.day }));
    expect(await screen.findByRole('status', { name: 'Loading log health' })).toBeInTheDocument();
    expect(screen.queryByText('files watcher failed: EMFILE')).toBeNull();
    const failed = createFakeHost({ 'health.summary': () => { throw new Error('health down'); } });
    renderWithIdx(<LogHealth />, { client: failed });
    expect(await screen.findByText('health down')).toBeInTheDocument();
    expect(screen.queryByText(C.empty.hour)).toBeNull();
  });
});

describe('IDX-1196 running now', () => {
  it('one Stop finishing does not re-enable the other', async () => {
    const MB = 1024 * 1024;
    const gates: Record<string, (v: { stopped: boolean }) => void> = {};
    const client = createFakeHost({
      'running.list': (() => undefined) as never,
      'processes.list': () => ({
        processes: [
          { pid: 10, kind: 'claude', sessionId: 's1', title: 'Fix the build', projectName: 'idx', rssBytes: MB, processCount: 1, startedAt: 1, idleMs: 0 },
          { pid: 11, kind: 'gemini', sessionId: 's2', title: 'Plan', projectName: 'site', rssBytes: MB, processCount: 1, startedAt: 1, idleMs: 0 },
        ],
        terminals: { count: 0, rssBytes: 0 },
        totalRssBytes: 2 * MB, idleStopMinutes: 45, maxLive: 48,
        budget: { automatic: true, pressure: 'normal', totalBytes: MB, availableBytes: MB, perChatBytes: MB, maxBytes: MB },
      }),
      'processes.stop': (p: { sessionId: string }) => new Promise((release) => { gates[p.sessionId] = release; }),
    } as never);
    const { user } = renderWithIdx(<RunningNow />, { client });
    const a = await screen.findByRole('button', { name: 'Stop Fix the build' });
    const b = screen.getByRole('button', { name: 'Stop Plan' });
    await user.click(a);
    await user.click(b);
    expect(a).toBeDisabled();
    expect(b).toBeDisabled();
    await act(async () => { gates.s1!({ stopped: true }); });
    await waitFor(() => expect(a).toBeEnabled());
    expect(b).toBeDisabled();
  });
});

describe('IDX-1196 search index poll', () => {
  it('a poll that started before the switch is turned off cannot turn it back on', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let n = 0;
    const poll = hold<SearchIndexStatus>();
    const building: SearchIndexStatus = { enabled: true, state: 'building', indexed: 1, total: 9 };
    const client = createFakeHost({
      'search.status': () => { n += 1; return n === 1 ? building : poll.promise; },
      'search.setEnabled': () => ({ enabled: false, state: 'off', indexed: 0, total: 0 }),
    });
    const { user } = renderWithIdx(<SearchIndexRow />, { client });
    const sw = await screen.findByRole('switch', { name: 'Index chat text for search' });
    await waitFor(() => expect(sw).toBeEnabled());
    await act(async () => { vi.advanceTimersByTime(SEARCH.index.statusPollMs); });
    await waitFor(() => expect(n).toBe(2));
    await user.click(sw);
    await waitFor(() => expect(sw).not.toBeChecked());
    expect(screen.getByText(/^Off\./)).toBeInTheDocument();
    await act(async () => { poll.release(building); });
    expect(sw).not.toBeChecked();
    expect(screen.getByText(/^Off\./)).toBeInTheDocument();
  });
});

describe('IDX-1196 supervisor', () => {
  const list = { enabled: true, watching: 0, checkedAt: 1, chats: [] };
  it('a late settings.get does not undo a rule the person just turned off', async () => {
    const gate = hold<Record<string, unknown>>();
    const client = createFakeHost({ 'supervisor.list': () => list, 'settings.get': () => gate.promise, 'settings.set': () => ({}) } as never);
    const { user } = renderWithIdx(<SupervisorCard />, { client });
    const sw = await screen.findByRole('switch', { name: 'Loop: Same call again and again' });
    await user.click(sw);
    expect(sw).not.toBeChecked();
    await act(async () => { gate.release({}); });
    expect(sw).not.toBeChecked();
  });

  it('a late settings.get does not replace a limit that is being typed', async () => {
    const gate = hold<Record<string, unknown>>();
    const client = createFakeHost({ 'supervisor.list': () => list, 'settings.get': () => gate.promise } as never);
    const { user } = renderWithIdx(<SupervisorCard />, { client });
    const box = await screen.findByRole('textbox', { name: 'Stuck: minutes' });
    await user.click(box);
    await user.type(box, '15');
    await act(async () => { gate.release({ supervisorLimits: { stuck: 99 } }); });
    expect(box).toHaveValue('15');
  });
});

describe('IDX-1196 backups', () => {
  const C = DB_RECOVERY.settings;
  const copy = (n: number) => ({ name: `idx-${n}.db`, bytes: 1000, createdAt: n, reason: 'daily' as const, schema: 24, usable: true });
  const snap = (over: object = {}) => ({
    dir: '/backups', keep: 7, keepDefault: 7, keepMin: 1, keepMax: 60, shortenDays: 90, shortenDefault: 90, shortenMin: 30, shortenMax: 365,
    backups: [copy(1), copy(2)], asides: 0, dbBytes: 1, ...over,
  });
  const asStatus = (data: ReturnType<typeof snap>) => ({ status: 'ready' as const, data, error: null, retry: () => undefined });

  it('cancel while the running-chat check is in flight does not restore', async () => {
    const gate = hold<unknown[]>();
    const client = createFakeHost({ 'session.list': () => gate.promise } as never);
    const { user } = renderWithIdx(<BackupsSection status={asStatus(snap()) as never} />, { client });
    await user.click(screen.getAllByTestId('backup-restore')[0]!);
    await user.click(screen.getByTestId('backup-restore-confirm'));
    await user.click(screen.getByRole('button', { name: C.restoreCancel }));
    await act(async () => { gate.release([]); });
    expect(pm().restoreBackup).not.toHaveBeenCalled();
  });

  it('a shorten save carries the keep number typed while the first save was in flight', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const gate = hold<{ keep: number; shortenDays: number }>();
    const client = createFakeHost({
      'db.setBackupKeep': (p: Record<string, unknown>) => { calls.push(p); return calls.length === 1 ? gate.promise : { keep: p.keep, shortenDays: p.shortenDays ?? 90 }; },
    } as never);
    const { user } = renderWithIdx(<BackupRetention status={asStatus(snap()) as never} />, { client });
    const keep = screen.getByRole('textbox', { name: C.keepLabel });
    await user.clear(keep);
    await user.type(keep, '10');
    await user.tab();
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({ keep: 10 });
    const shorten = screen.getByRole('textbox', { name: C.shortenLabel });
    await user.clear(shorten);
    await user.type(shorten, '60');
    await user.tab();
    expect(calls).toHaveLength(1);
    await act(async () => { gate.release({ keep: 10, shortenDays: 90 }); });
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toEqual({ keep: 10, shortenDays: 60 });
  });

  it('clearing a bad retention number clears the error', async () => {
    const client = createFakeHost();
    const { user } = renderWithIdx(<BackupRetention status={asStatus(snap()) as never} />, { client });
    const keep = screen.getByRole('textbox', { name: C.keepLabel });
    await user.clear(keep);
    await user.type(keep, '9999');
    await user.tab();
    expect(screen.getByText('Enter a whole number from 1 to 60.')).toBeInTheDocument();
    await user.clear(keep);
    await user.tab();
    expect(screen.queryByText('Enter a whole number from 1 to 60.')).toBeNull();
    expect(client.calls.filter((c) => c.method === 'db.setBackupKeep')).toEqual([]);
  });
});

describe('IDX-1196 copies, rollback, jira, cli path', () => {
  it('confirming reclaim twice deletes once', async () => {
    const gate = hold<{ freed: number }>();
    const client = createFakeHost({
      'worktree.copies': () => ({ copies: [{ sessionId: 's1', title: 'Old chat', branch: 'idx/s1', idle: true, bytes: 2048, paths: ['dist'] }] }),
      'worktree.reclaim': () => gate.promise,
    });
    const { user } = renderWithIdx(<ChatCopies />, { client });
    const C = WORKTREE_TASK.copy;
    await user.click(await screen.findByRole('button', { name: C.reclaim }));
    const go = screen.getByRole('button', { name: C.reclaimConfirm });
    await user.click(go);
    // The confirm disables as soon as the reclaim is in flight, so a second click cannot send another.
    expect(go).toBeDisabled();
    expect(client.calls.filter((c) => c.method === 'worktree.reclaim')).toHaveLength(1);
    await act(async () => { gate.release({ freed: 2048 }); });
  });

  it('a rejected install shows the error', async () => {
    vi.mocked(pm().rollback.info).mockResolvedValue({
      state: 'ready', current: '0.1.56', currentSchema: 29, targetSchema: 29, viaUpdater: true,
      target: { version: '0.1.55', tag: 'v0.1.55', date: '2026-10-28', downloadBase: 'http://x/', zipUrl: 'http://x/a.zip', dmgUrl: 'http://x/a.dmg' },
      restore: { kind: 'none' },
    } as never);
    vi.mocked(pm().rollback.install).mockRejectedValue(new Error('disk full'));
    const { user } = renderWithIdx(<PreviousVersion />);
    await user.click(await screen.findByRole('button', { name: ROLLBACK.copy.button('0.1.55') }));
    await user.click(await screen.findByTestId('rollback-confirm-button'));
    expect(await screen.findByRole('alert')).toHaveTextContent('disk full');
  });

  it('jira status does not wipe a site the person already typed', async () => {
    useLabsStore.setState({ snapshot: { features: [{ id: JIRA_LINKS.labId, name: 'Jira', what: 'w', writes: 'Reads only.', since: '0.1.60', ships: 'limited', limited: { kind: 'projects' }, state: 'on', projects: [], cap: null }] }, load: 'ready' });
    const gate = hold<{ enabled: boolean; configured: boolean; site: string; email: string; tokenHint: null }>();
    const client = createFakeHost({ 'jira.status': () => gate.promise });
    const { user } = renderWithIdx(<JiraCard />, { client });
    await user.click(screen.getByTestId('jira-fold').querySelector('button')!); // ticket 1327: the form is one closed row until opened
    const site = screen.getByLabelText(JIRA_LINKS.copy.site);
    await user.type(site, 'https://mine.example');
    await act(async () => { gate.release({ enabled: true, configured: true, site: 'https://old.example', email: 'old@example.com', tokenHint: null }); });
    expect(site).toHaveValue('https://mine.example');
    expect(screen.getByLabelText(JIRA_LINKS.copy.email)).toHaveValue('old@example.com');
  });

  it('a path typed while an earlier save is in flight stays in the field', async () => {
    const gate = hold<Record<string, unknown>>();
    let stored: Record<string, unknown> = { sandboxCleanupDays: 0, claudePath: '/opt/old' };
    function Box() {
      const cli = useCliPath(CLAUDE_SPEC);
      return <CliPathLine cli={cli} />;
    }
    const client = createFakeHost({
      'settings.get': () => stored,
      'settings.set': (p: Record<string, unknown>) => { const next = { ...stored, ...p }; return gate.promise.then(() => { stored = next; return stored; }); },
      'claude.check': (): ClaudeCheck => ({ found: true, path: '/opt/old', source: 'setting', version: '1', signedIn: true, tried: [] }),
    } as never);
    const { user } = renderWithIdx(<HostSettingsProvider><Box /></HostSettingsProvider>, { client });
    const field = await screen.findByRole('textbox', { name: 'Claude Code path' });
    await waitFor(() => expect(field).toHaveValue('/opt/old'));
    await user.clear(field);
    await user.type(field, '/opt/a{Enter}');
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'settings.set')).toHaveLength(1));
    await user.clear(field);
    await user.type(field, '/opt/b');
    await act(async () => { gate.release({}); });
    expect(field).toHaveValue('/opt/b');
  });
});

describe('IDX-1196 remove all data and mcp', () => {
  it('cancel while the running-chat check is in flight does not delete', async () => {
    const gate = hold<unknown[]>();
    const client = createFakeHost({ 'session.list': () => gate.promise } as never);
    const { user } = renderWithIdx(<><SettingsView /></>, { client, state: { view: 'settings', settingsSection: 'data' } });
    await user.click(await screen.findByRole('button', { name: DATA_REMOVAL.copy.button('IDX') }));
    const dialog = screen.getByRole('dialog', { name: DATA_REMOVAL.copy.title('IDX') });
    await user.type(within(dialog).getByRole('textbox', { name: 'Type IDX to confirm' }), 'IDX');
    await user.click(within(dialog).getByRole('button', { name: DATA_REMOVAL.copy.confirm }));
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await act(async () => { gate.release([]); });
    expect(pm().removeAllData).not.toHaveBeenCalled();
  });

  it('a toggle that finishes after a reload does not put the old server list back', async () => {
    const base: McpServer[] = [{ name: 'github', status: 'connected', scope: 'user', toolCount: 1 }];
    const gate = hold<{ sessionId: string; servers: McpServer[] }>();
    let n = 0;
    const client = createFakeHost({
      'mcp.status': () => {
        n += 1;
        return n === 1 ? { sessionId: 's1', servers: base } : { sessionId: 's1', servers: [{ name: 'after', status: 'connected', toolCount: 1 }] };
      },
      'mcp.toggle': () => gate.promise,
    } as never);
    function Box() {
      const [reload, setReload] = useState(0);
      return <><button type="button" onClick={() => setReload((v) => v + 1)}>reload</button><McpServers sessionId="s1" reload={reload} /></>;
    }
    const { user } = renderWithIdx(<Box />, { client });
    await user.click(await screen.findByRole('button', { name: 'Turn off github' }));
    await user.click(screen.getByRole('button', { name: 'reload' }));
    expect(await screen.findByText('after')).toBeInTheDocument();
    await act(async () => { gate.release({ sessionId: 's1', servers: base }); });
    expect(screen.getByText('after')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Turn off github' })).toBeNull();
  });
});

describe('IDX-1196 settings search and reveal', () => {
  const ui = <><SettingsNav /><SettingsView /></>;

  it('a missing key does not fall through to the section', () => {
    const root = document.createElement('div');
    root.innerHTML = '<section data-settings-section="chats"><h2>Chats</h2></section>';
    expect(findTarget(root, { page: 'general', key: 'recapAfter', section: 'chats', nonce: 1 })).toBeNull();
    const row = document.createElement('div');
    row.setAttribute('data-setting-key', 'displaySize');
    row.innerHTML = '<button data-testid="setting-reset">Reset</button><input type="radio" checked />';
    root.append(row);
    expect(findTarget(root, { page: 'appearance', key: 'displaySize', section: 'size', nonce: 2 })).toBe(row);
  });

  it('no matches leaves the combobox collapsed, and Enter on a hit does too', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'general' } });
    const box = screen.getByRole('combobox', { name: 'Search settings' });
    await user.type(box, 'qqqq');
    expect(box).toHaveAttribute('aria-expanded', 'false');
    await user.clear(box);
    await user.type(box, 'display size');
    expect(box).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(box).toHaveAttribute('aria-expanded', 'false'));
  });

  it('reveal focuses the control, not the reset button', () => {
    // A changed row: Reset (and the help mark) sit before the control in the row. The reveal must land on the control.
    const row = document.createElement('div');
    row.innerHTML = '<button type="button" data-testid="setting-reset">Reset</button><button type="button" data-setting-help>?</button><button type="button" id="ctl">Auto</button>';
    document.body.appendChild(row);
    focusRevealed(row);
    expect(document.activeElement?.id).toBe('ctl');
    row.remove();
  });

  it('Escape in an empty search box leaves Settings', async () => {
    const { user, store } = renderWithIdx(ui, { state: { view: 'settings', settingsReturn: 'home', settingsSection: 'general' } });
    const box = screen.getByRole('combobox', { name: 'Search settings' });
    box.focus();
    await user.keyboard('{Escape}');
    expect(store.getState().view).toBe('home');
  });
});

describe('IDX-1196 accounts', () => {
  it('a parent refresh while a later click is in flight does not undo that click', async () => {
    const gates: Array<(v: ReturnType<typeof makeProfile>) => void> = [];
    const client = createFakeHost({ 'profile.setEnv': () => new Promise((release) => { gates.push(release); }) });
    function Wrap() {
      const [env, setEnv] = useState<Record<string, string>>({});
      const account = makeProfile({ id: 'g4', label: 'Google', provider: 'gemini', kind: 'gemini-google', env });
      return (
        <>
          <button type="button" onClick={() => setEnv({ [AGY_CHAT.accountEnv]: AGY_CHAT.businessValue })}>refresh</button>
          <AgyBusinessToggle account={account} onChanged={() => undefined} />
        </>
      );
    }
    const { user } = renderWithIdx(<Wrap />, { client });
    const sw = screen.getByRole('switch', { name: AGY_CHAT.copy.businessToggle });
    await user.click(sw);
    await user.click(sw);
    expect(sw).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'refresh' }));
    expect(sw).not.toBeChecked();
    const profile = makeProfile({ id: 'g4', label: 'Google', provider: 'gemini', kind: 'gemini-google' });
    await act(async () => { gates[0]!(profile); gates[1]!(profile); });
    expect(sw).not.toBeChecked();
  });

  it('an older account status does not replace a newer one', async () => {
    const acct = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });
    const store = createIdxStore('w1', { profiles: [acct], view: 'settings', settingsSection: 'profiles' });
    const older = hold<AccountStatus>();
    const newer = hold<AccountStatus>();
    const c1 = createFakeHost({ 'account.status': () => older.promise, 'account.lastStatus': () => [], 'profile.list': () => [acct] });
    const c2 = createFakeHost({ 'account.status': () => newer.promise, 'account.lastStatus': () => [], 'profile.list': () => [acct] });
    const box = (client: FakeHost) => <IdxProvider store={store} client={client}><AccountsController><AccountList provider="claude" /></AccountsController></IdxProvider>;
    const view = render(box(c1));
    await waitFor(() => expect(c1.calls.some((c) => c.method === 'account.status')).toBe(true));
    view.rerender(box(c2));
    await waitFor(() => expect(c2.calls.some((c) => c.method === 'account.status')).toBe(true));
    await act(async () => { newer.release({ id: 'personal', state: 'signed-in', checkedAt: 20 }); });
    await waitFor(() => expect(document.querySelector('[data-account-state="signed-in"]')).not.toBeNull());
    await act(async () => { older.release({ id: 'personal', state: 'not-signed-in', checkedAt: 1 }); });
    expect(document.querySelector('[data-account-state="signed-in"]')).not.toBeNull();
    expect(document.querySelector('[data-account-state="not-signed-in"]')).toBeNull();
  });

  it('removing the last account closes its sign-in terminal', async () => {
    const acct = makeProfile({ id: 'p1', label: 'Personal', kind: 'claude-default' });
    useSignIn.setState({ byAccount: { p1: { accountId: 'p1', mode: 'login', terminalId: 'term-1', phase: 'running', startedAt: 1, shown: true } } });
    const client = createFakeHost({
      'profile.list': () => [acct],
      'account.lastStatus': () => [],
      'account.status': () => ({ id: 'p1', state: 'signed-in', checkedAt: 1 }),
    });
    const { store } = renderWithIdx(<AccountsController><span>accounts</span></AccountsController>, { client, state: { profiles: [acct], view: 'settings' } });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'profile.list')).toBe(true));
    expect(client.calls.some((c) => c.method === 'terminal.close')).toBe(false);
    act(() => store.setState({ profiles: [] }));
    await waitFor(() => expect(client.calls).toContainEqual({ method: 'terminal.close', params: { terminalId: 'term-1' } }));
    expect(useSignIn.getState().byAccount.p1).toBeUndefined();
  });

  it('cancel drops a typed API key, and a late create does not close the next add', async () => {
    const accounts = [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' })];
    const gate = hold<ReturnType<typeof makeProfile>>();
    const client = createFakeHost({
      'profile.list': () => accounts,
      'account.status': ((p: { id: string }) => ({ id: p.id, state: 'signed-in', checkedAt: 1 })) as never,
      'account.retiredFolders': (() => []) as never,
      'account.create': () => gate.promise,
    } as never);
    const { user } = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles', profiles: accounts } });
    await user.click(await screen.findByRole('button', { name: 'Add account' }));
    const form = await screen.findByRole('form', { name: 'Add an account' });
    await user.click(within(form).getByRole('radio', { name: /^Claude API key/ }));
    await user.type(within(form).getByLabelText('Console API key'), 'sk-ant-secret');
    await user.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add account' }));
    const again = await screen.findByRole('form', { name: 'Add an account' });
    expect(within(again).queryByDisplayValue('sk-ant-secret')).toBeNull();
    await user.click(within(again).getByRole('button', { name: 'Add' }));
    const created = client.calls.filter((c) => c.method === 'account.create');
    expect(created).toHaveLength(1);
    expect(created[0]!.params).toMatchObject({ kind: 'claude-subscription', config: {} });
    expect(JSON.stringify(created[0]!.params)).not.toContain('sk-ant-secret');
    // Escape while the create is in flight bumps the dialog's session. The late success must not close the next one.
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Add an account' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add account' }));
    const third = await screen.findByRole('form', { name: 'Add an account' });
    const name = within(third).getByRole('textbox', { name: 'Account name' });
    await user.clear(name);
    await user.type(name, 'Kept open');
    await act(async () => { gate.release(makeProfile({ id: 'new', label: 'Claude account 2', kind: 'claude-subscription' })); });
    expect(screen.getByRole('dialog', { name: 'Add an account' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Account name' })).toHaveValue('Kept open');
  });

  it('a diagnosis for the account just closed does not paint on the next one', async () => {
    const alpha = makeProfile({ id: 'a', label: 'Alpha', kind: 'claude-default' });
    const beta = makeProfile({ id: 'b', label: 'Beta', kind: 'claude-subscription' });
    const gates: Record<string, (v: unknown) => void> = {};
    const client = createFakeHost({
      'profile.list': () => [alpha, beta],
      'account.status': ((p: { id: string }) => ({ id: p.id, state: 'signed-in', checkedAt: 1 })) as never,
      'account.lastStatus': () => [],
      'account.diagnose': (p: { id: string }) => new Promise((release) => { gates[p.id] = release; }),
    } as never);
    const { user } = renderWithIdx(
      <AccountsController><AccountList provider="claude" /></AccountsController>,
      { client, state: { profiles: [alpha, beta], view: 'settings' } },
    );
    await user.click(await screen.findByRole('button', { name: 'Alpha: more' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Diagnose…' }));
    await waitFor(() => expect(gates.a).toBeTypeOf('function'));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.click(await screen.findByRole('button', { name: 'Beta: more' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Diagnose…' }));
    await waitFor(() => expect(gates.b).toBeTypeOf('function'));
    await act(async () => {
      gates.a!({ id: 'a', label: 'Alpha', kind: 'claude-default', at: 1, folderExists: true, folderHas: [], findings: [{ id: 'x', title: 'ONLY-A', next: 'do a' }] });
    });
    expect(screen.queryByText('ONLY-A')).toBeNull();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

describe('IDX-1196 detect all', () => {
  it('a failed save is a toast and a second click does not start another detect', async () => {
    const found = (bin: string) => () => ({ found: true, path: `/bin/${bin}`, tried: [], source: 'common', version: '1.0.0', signedIn: null, auth: 'none', agyFound: false, keyFound: true });
    const gate = hold<never>();
    const accounts = [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' })];
    const client = createFakeHost({
      'profile.list': () => accounts,
      'account.status': ((p: { id: string }) => ({ id: p.id, state: 'signed-in', checkedAt: 1 })) as never,
      'settings.get': () => ({ sandboxCleanupDays: 0 }),
      'settings.set': () => gate.promise,
      'claude.check': found('claude'), 'gemini.check': found('gemini'), 'grok.check': found('grok'), 'cursor.check': found('cursor'),
      'kimi.check': found('kimi'), 'opencode.check': found('opencode'), 'dsh.check': found('dsh'),
    } as never);
    const rejections: unknown[] = [];
    const onRej = (e: unknown) => { rejections.push(e); };
    process.on('unhandledRejection', onRej);
    try {
      const { user } = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles', profiles: accounts } });
      const button = await screen.findByRole('button', { name: 'Detect all' });
      await waitFor(() => expect(button).toBeEnabled());
      await user.click(button);
      await waitFor(() => expect(client.calls.filter((c) => c.method === 'settings.set')).toHaveLength(1));
      expect(button).toBeDisabled();
      await act(async () => { gate.reject(new Error('disk full')); });
      await waitFor(() => expect(useToasts.getState().items.map((t) => t.title)).toContain("Detect all didn't finish"));
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      expect(rejections).toEqual([]);
      expect(client.calls.filter((c) => c.method === 'settings.set')).toHaveLength(1);
    } finally {
      process.off('unhandledRejection', onRej);
    }
  });
});

