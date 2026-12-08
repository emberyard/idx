import { getPreloadMock as pm } from '../test/preloadMock';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CLAUDE_CLI, GEMINI_CLI, OBSERVABILITY } from '#config';
import type { MenuCommand } from '../host/preload';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';
import { ToastViewport } from '../ui';
import { ReportProblem } from './LookExtras';
import { useGlobalShortcuts } from '../app/useGlobalShortcuts';
import { ErrorBoundary } from '../app/ErrorBoundary';
import { ReportIssueDialog } from '../obs/ReportIssueDialog';
import { installGlobalErrorHandlers, useCrashProbe } from '../obs/obs';

const today = new Date();
const day = (offset: number) => { const d = new Date(today); d.setDate(d.getDate() - offset); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const host = (over: Parameters<typeof createFakeHost>[0] = {}) => createFakeHost({
  'diagnostics.info': () => ({ hostVersion: '0.1.6', protocol: 1, nodeVersion: '22.22.2', pid: 11, uptimeMs: 3_600_000, memory: { rssBytes: 150 * 1024 * 1024, heapUsedBytes: 1 }, sessions: { total: 9, live: 2, working: 1 }, terminals: 3, sdk: { 'claude-agent-sdk': '0.3.296' }, dbBytes: 1 }),
  'claude.check': () => ({ found: true, path: '~/.local/bin/claude', version: '2.1.295', signedIn: true, tried: [] }),
  'gemini.check': () => ({ found: false, auth: 'none', agyFound: false, tried: [] }),
  'shellEnv.status': () => ({ source: 'fallback', shell: '/bin/zsh', path: '/opt/homebrew/bin:/usr/bin:/bin', resolvedAt: 1, durationMs: 10000, timedOut: true, imported: ['PATH'] }),
  'metrics.week': () => ({
    days: [
      { day: day(1), values: { 'prompts.claude': 10, 'prompts.gemini': 2, 'chats.started.claude': 3, 'tools.Bash': 7, 'tools.Read': 9, 'tokens.in.sonnet': 12_000, 'tokens.out.sonnet': 3_000, 'cost.sonnet': 1.25, approvals: 4, denials: 1, projectSwitches: 6, 'turns.claude': 10 } },
      { day: day(0), values: { 'prompts.claude': 5 } },
    ],
    timings: { chatSwitch: { count: 4, avgMs: 40, maxMs: 90, lastMs: 35 }, firstToken: { count: 3, avgMs: 1800, maxMs: 2500, lastMs: 1500 } },
  }),
  ...over,
});
const diag = { state: { view: 'settings' as const, settingsSection: 'diagnostics' as const } };

describe('Settings ▸ Diagnostics (ticket 67)', () => {
  it('a missing Claude Code lists the places it looked in a fold, not in the notice', async () => {
    const tried = ['/Users/me/.local/bin/claude', '/opt/homebrew/bin/claude'];
    const client = host({ 'claude.check': () => ({ found: false, signedIn: null, tried, error: CLAUDE_CLI.notFoundMessage }) });
    const { user } = renderWithIdx(<ReportProblem />, { ...diag, client });
    await user.click(screen.getByTestId('report-versions')); // IDX-1680: Versions left Diagnostics for Data and about > Report a problem
    const fold = await screen.findByTestId('claude-checked-places');
    expect(fold).toHaveTextContent(CLAUDE_CLI.checkedHeading(2));
    expect(screen.queryByText(tried[0]!)).toBeNull(); // closed until asked for
    await user.click(within(fold).getByRole('button'));
    expect(screen.getByText(tried[0]!)).toBeInTheDocument();
    expect(screen.getByText(tried[1]!)).toBeInTheDocument();
  });

  it('shows versions, health, budgets with measured values, disk use and recent errors', async () => {
    const { user } = renderWithIdx(<><SettingsNav /><SettingsView /><ReportProblem /></>, { ...diag, client: host() });
    expect(screen.getByRole('heading', { name: 'Diagnostics' })).toBeInTheDocument();
    await user.click(screen.getByTestId('report-versions')); // IDX-1680: versions and recent errors sit under Data and about > Report a problem
    await user.click(screen.getByTestId('report-errors'));
    expect(await screen.findByText('2.1.295')).toBeInTheDocument(); // Claude Code version
    expect(screen.getByText('Not found')).toBeInTheDocument(); // Gemini CLI
    expect(screen.getByText('0.3.296')).toBeInTheDocument(); // SDK
    expect(screen.getByText(/2 with a live process · 1 working · 9 total/)).toBeInTheDocument();
    expect(screen.getByText(/Up 1h 0m · 150 MB/)).toBeInTheDocument();
    expect(screen.queryByText(/pid 11/)).toBeNull();
    // IDX-73: where children's PATH came from.
    expect(screen.getByText('fallback · /bin/zsh · 10000 ms · timed out')).toBeInTheDocument();
    expect(screen.getByText('/opt/homebrew/bin:/usr/bin:/bin')).toBeInTheDocument();
    // Budgets from config next to the latest measured value.
    expect(screen.getByText(/Budget 100 ms · 4 measured this week, average 40 ms/)).toBeInTheDocument();
    expect(screen.getByText('35 ms')).toBeInTheDocument();
    expect(screen.getByText('730 ms')).toBeInTheDocument(); // startup from main
    // The time and usage cards left (they live in Activity and Data).
    expect(screen.queryByTestId('time-open')).toBeNull();
    expect(screen.queryByText('Your week')).toBeNull();
    expect(screen.queryByTestId('your-week')).toBeNull();
    // Disk + errors with details.
    expect(screen.getByText('50 MB')).toBeInTheDocument();
    const errs = screen.getByRole('list', { name: 'Recent errors' });
    await user.click(within(errs).getByRole('button', { name: /Background service stopped/ }));
    expect(screen.getByLabelText('Error details').textContent).toContain('pid 11');
    await user.click(screen.getByRole('button', { name: 'Clear errors' }));
    expect(pm().obs.clearErrors).toHaveBeenCalled();
  });

  it('IDX-709: the daily real-agent check is Off by default, switches on, and lists the last run per agent', async () => {
    let enabled = false;
    const runs = [{ at: 1_700_000_000_000, results: [
      { cli: 'claude', status: 'pass' as const, version: '2.1.296', ms: 4200, detail: 'ok', harness: 'verified' as const },
      { cli: 'agy', status: 'pass' as const, version: '1.4.12', ms: 9000, detail: 'ok', harness: 'newer' as const },
      { cli: 'grok', status: 'signed-out' as const, version: '1.0.70', ms: 800, detail: 'Not signed in (IDX never signs in for you)', harness: 'unknown' as const },
      { cli: 'cursor', status: 'missing' as const, version: null, ms: 0, detail: 'Not installed', harness: 'unknown' as const },
    ] }];
    const h = host();
    // Slow answer on purpose: the switch renders (disabled) before the answer lands, so the test must wait for the data, not just the switch.
    h.handlers['smoke.last'] = async () => { await new Promise((r) => setTimeout(r, 50)); return { enabled, runs }; };
    h.handlers['settings.set'] = (p) => { enabled = p.dailyRealCliCheck ?? false; return { sandboxCleanupDays: 0, dailyRealCliCheck: enabled }; };
    const { user } = renderWithIdx(<><SettingsNav /><SettingsView /></>, { ...diag, client: h });
    const sw = await screen.findByRole('switch', { name: 'Daily real-agent check' });
    await waitFor(() => { expect(sw).toBeEnabled(); });
    expect(sw).not.toBeChecked();
    await screen.findByTestId('smoke-claude');
    expect(within(screen.getByTestId('smoke-claude')).getByText('Answered')).toBeInTheDocument();
    expect(within(screen.getByTestId('smoke-agy')).getByText('Newer than checked: check the agent')).toBeInTheDocument();
    expect(within(screen.getByTestId('smoke-grok')).getByText('Signed out')).toBeInTheDocument();
    expect(within(screen.getByTestId('smoke-cursor')).getByText('Not installed')).toBeInTheDocument();
    expect(screen.getByText('2 of 3 answered')).toBeInTheDocument();
    await user.click(sw);
    expect(h.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ dailyRealCliCheck: true });
    await waitFor(() => { expect(screen.getByRole('switch', { name: 'Daily real-agent check' })).toBeChecked(); });
  });

  it('IDX-107: a Gemini CLI newer than the verified range gets a calm note; a verified one does not', async () => {
    const withGemini = (version: string) => {
      const h = host();
      return createFakeHost({ ...h.handlers, 'gemini.check': () => ({ found: true, path: '/opt/homebrew/bin/gemini', version, auth: 'api-key', agyFound: false, tried: [] }) });
    };
    const newer = renderWithIdx(<ReportProblem />, { ...diag, client: withGemini('0.66.0') });
    await newer.user.click(screen.getByTestId('report-versions'));
    const row = await screen.findByTestId('gemini-cli-version');
    expect(within(row).getByText('0.66.0')).toBeInTheDocument();
    expect(within(row).getByText('Newer than checked')).toBeInTheDocument();
    expect(screen.getByText(/Newer than the Gemini CLI versions \S+ was checked with \(up to \d+\.\d+\.\d+\)/)).toBeInTheDocument();
    newer.unmount();
    const again = renderWithIdx(<ReportProblem />, { ...diag, client: withGemini(GEMINI_CLI.verified.max) });
    await again.user.click(screen.getByTestId('report-versions'));
    const ok = await screen.findByTestId('gemini-cli-version');
    expect(within(ok).getByText(GEMINI_CLI.verified.max)).toBeInTheDocument();
    expect(within(ok).queryByText('Newer than checked')).toBeNull();
  });

  it('the process number sits behind the kit fold, not a raw details element, and the nav indents its Advanced entries', async () => {
    renderWithIdx(<><SettingsNav /><SettingsView /></>, { ...diag, client: host() });
    await screen.findByText('Restarts since launch');
    expect(document.querySelector('details')).toBeNull();
    const row = document.querySelector('[data-settings-section="Health"]')!;
    const fold = row.querySelector('[data-kit="fold"]');
    expect(fold).not.toBeNull();
    expect(row.textContent).not.toMatch(/Process number/);
    // the stop reason is on the description line itself, not behind Details
    expect(row.textContent).toContain('Last stopped');
    expect(row.textContent).toContain('SIGSEGV');
    expect(document.querySelector('[data-testid="settings-nav-updates"]')).toBeNull(); // IDX-1680: Diagnostics is not in the list
  });

  it('IDX-1419: Show logs opens the logs here, readable, and never hands the folder to Finder', async () => {
    const line = JSON.stringify({ ts: new Date().toISOString(), level: 'error', component: 'host', msg: 'Background service stopped (SIGSEGV)', pid: 11 });
    vi.mocked(pm().obs.readLog).mockImplementation(async (name: string) => ({ name, text: `${line}\nplain output line\n`, bytes: 2048, found: true, cut: false, files: ['host.jsonl', 'main.jsonl'] }));
    renderWithIdx(<SettingsView />, { ...diag, client: host() });
    await screen.findByText('Restarts since launch');
    const button = screen.getByTestId('diagnostics-show-logs');
    expect(button).toHaveTextContent('Show logs');
    act(() => { button.click(); });
    const viewer = await screen.findByTestId('log-viewer');
    const lines = await within(viewer).findByTestId('log-viewer-lines');
    expect(pm().obs.readLog).toHaveBeenCalledWith('main.jsonl');
    expect(lines).toHaveTextContent('Background service stopped (SIGSEGV)');
    expect(lines).toHaveTextContent('pid=11');
    expect(lines).toHaveTextContent('plain output line');
    expect(lines).not.toHaveTextContent('"msg"');
    expect(viewer).toHaveTextContent(OBSERVABILITY.viewer.copy.whole(2));
    expect(within(viewer).getByTestId('log-viewer-pick')).toHaveTextContent('App');
    expect(pm().obs.revealLogs).not.toHaveBeenCalled();
    act(() => { within(viewer).getByRole('button', { name: OBSERVABILITY.viewer.copy.finder }).click(); });
    await waitFor(() => expect(pm().obs.revealLogs).toHaveBeenCalledTimes(1));
    expect(button).toHaveTextContent(OBSERVABILITY.viewer.copy.hide);
  });

  it('IDX-1165: each home key renders once, in the spec order, with the page head buttons', async () => {
    renderWithIdx(<><SettingsNav /><SettingsView /></>, { ...diag, client: host() });
    await screen.findByText('Restarts since launch');
    for (const k of ['approvalAlwaysAsk', 'dailyRealCliCheck', 'supervisorOff', 'supervisorLimits', 'action:refreshLoginShell', 'action:rebuildIndexes']) {
      expect(document.querySelectorAll(`[data-setting-key="${k}"]`), k).toHaveLength(1);
    }
    expect(document.querySelector('[data-setting-key="agentsControlMacApps"]')).toBeNull(); // Trust renders it
    expect(await screen.findByRole('button', { name: 'Refresh' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show logs' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Report an issue…' })).toBeInTheDocument();
    const names = [...document.querySelectorAll('[data-settings-section]')].map((n) => n.getAttribute('data-settings-section'));
    const order = ['Health', 'Agent processes', 'Supervisor', 'Approvals log', 'Real agent check', 'Tools PATH', 'Rebuild indexes'];
    expect(names.filter((n) => order.includes(n ?? ''))).toEqual(order);
    expect(screen.queryByText('Account usage')).toBeNull();
    expect(screen.queryByText('Your week')).toBeNull();
    expect(screen.queryByTestId('time-open')).toBeNull();
    expect(screen.queryByText('Background service version')).toBeNull(); // moved to Report a problem
  });

  it('IDX-1165: Refresh login shell calls shellEnv.refresh once and shows the new PATH', async () => {
    const h = host();
    h.handlers['shellEnv.refresh'] = () => ({ source: 'login-shell', shell: '/bin/zsh', path: '/new/bin', resolvedAt: 2, durationMs: 120, timedOut: false, imported: ['PATH'] });
    const { user } = renderWithIdx(<><SettingsNav /><SettingsView /></>, { ...diag, client: h });
    await screen.findByText('fallback · /bin/zsh · 10000 ms · timed out');
    await user.click(screen.getByRole('button', { name: 'Refresh login shell' }));
    expect(await screen.findByText('/new/bin')).toBeInTheDocument();
    expect(h.calls.filter((c) => c.method === 'shellEnv.refresh')).toHaveLength(1);
    expect(screen.getByText('login shell · /bin/zsh · 120 ms')).toBeInTheDocument();
  });

  it('IDX-1165: Rebuild search indexes runs both rebuilds, and leaves an index that is off alone', async () => {
    const h = host();
    const { user } = renderWithIdx(<><SettingsNav /><SettingsView /></>, { ...diag, client: h });
    await screen.findByText('Restarts since launch');
    const row = document.querySelector('[data-setting-key="action:rebuildIndexes"]') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: 'Rebuild' }));
    await waitFor(() => { expect(h.calls.filter((c) => c.method === 'search.rebuild')).toHaveLength(1); });
    expect(h.calls.filter((c) => c.method === 'recall.rebuild')).toHaveLength(1);
    const off = host();
    off.handlers['recall.status'] = () => ({ enabled: false, state: 'off', chats: 0, messages: 0, bytes: 0, lastPassAt: null, unreadable: [] });
    const second = renderWithIdx(<><SettingsNav /><SettingsView /></>, { ...diag, client: off });
    await second.user.click(await within(second.container).findByRole('button', { name: 'Rebuild' }));
    await waitFor(() => { expect(off.calls.filter((c) => c.method === 'search.rebuild')).toHaveLength(1); });
    expect(off.calls.filter((c) => c.method === 'recall.rebuild')).toHaveLength(0);
  });

  it('Report an issue… previews every file, then saves to Downloads (nothing uploaded)', async () => {
    const { user } = renderWithIdx(<><SettingsView /><ReportIssueDialog /><ToastViewport /></>, { ...diag, client: host() });
    await user.click(await screen.findByRole('button', { name: 'Report an issue…' }));
    const dialog = screen.getByRole('dialog', { name: 'Report an issue' });
    expect(within(dialog).getByText(/Nothing is uploaded/)).toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: 'What happened' }), 'It froze');
    await user.click(within(dialog).getByRole('button', { name: 'Preview contents' }));
    expect(pm().obs.bundlePreview).toHaveBeenCalledWith('It froze');
    expect(within(dialog).getByLabelText('Contents of manifest.json').textContent).toBe('{"app":"IDX"}');
    await user.click(within(dialog).getByRole('button', { name: /errors\.json/ }));
    expect(within(dialog).getByLabelText('Contents of errors.json').textContent).toBe('[]');
    await user.click(within(dialog).getByRole('button', { name: 'Save to Downloads' }));
    expect(pm().obs.bundleSave).toHaveBeenCalledWith('It froze');
    expect(await screen.findByText('Report saved to Downloads')).toBeInTheDocument();
  });

  it('Help ▸ Report an Issue… opens the dialog', async () => {
    const subs: Array<(c: MenuCommand) => void> = [];
    vi.mocked(pm().onMenuCommand).mockImplementation((cb) => { subs.push(cb); return () => {}; });
    const Shortcuts = () => { useGlobalShortcuts(); return null; };
    renderWithIdx(<><Shortcuts /><ReportIssueDialog /></>, { client: host() });
    act(() => { for (const s of subs) s(OBSERVABILITY.menuCommand); });
    expect(await screen.findByRole('dialog', { name: 'Report an issue' })).toBeInTheDocument();
  });
});

describe('renderer error capture (ticket 67)', () => {
  it('a boundary hit is reported to main (label, message, stack) and shows the calm notice', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<><ErrorBoundary label="The transcript"><p>ok</p></ErrorBoundary><ToastViewport /></>);
    act(() => { useCrashProbe.getState().arm('The transcript'); });
    expect(await screen.findByText('The transcript hit a problem')).toBeInTheDocument();
    expect(pm().obs.report).toHaveBeenCalledWith(expect.objectContaining({ component: 'The transcript', kind: 'boundary', message: 'Test render error in The transcript', stack: expect.stringContaining('Test render error') }));
    expect(screen.getByText(OBSERVABILITY.notice.title('the transcript'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: OBSERVABILITY.notice.detailsLabel })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: OBSERVABILITY.notice.reportLabel })).toBeInTheDocument();
  });

  it('window errors and unhandled rejections are reported; ResizeObserver noise is not', async () => {
    const off = installGlobalErrorHandlers(window);
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('async boom'), message: 'async boom' }));
    window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.' }));
    const rejection = new Event('unhandledrejection') as PromiseRejectionEvent;
    Object.defineProperty(rejection, 'reason', { value: new TypeError('no data') });
    window.dispatchEvent(rejection);
    off();
    await waitFor(() => expect(pm().obs.report).toHaveBeenCalledTimes(2));
    expect(vi.mocked(pm().obs.report).mock.calls.map(([r]) => [r.kind, r.message])).toEqual([['onerror', 'async boom'], ['unhandledRejection', 'TypeError: no data']]);
  });

  it('main-pushed notices (host crash) show the same notice', async () => {
    const subs: Array<(n: { id: string; component: string; where: string; message: string }) => void> = [];
    vi.mocked(pm().obs.onNotice).mockImplementation((cb) => { subs.push(cb); return () => {}; });
    const { useObservability } = await import('../obs/useObservability');
    const Obs = () => { useObservability(); return null; };
    renderWithIdx(<><Obs /><ToastViewport /></>, { client: host() });
    act(() => { for (const s of subs) s({ id: 'e1', component: 'host', where: 'the background service', message: 'Background service stopped' }); });
    expect(await screen.findByText(OBSERVABILITY.notice.title('the background service'))).toBeInTheDocument();
  });

  it('ticket 76: 300 errors show a bounded list with "Show all N" and a filter', async () => {
    const base = await pm().obs.diagnostics();
    const errors = Array.from({ length: 300 }, (_, i) => ({ ...base.errors[0]!, id: `e${i}`, message: i === 123 ? 'Disk quota exceeded' : `Failure ${i}` }));
    vi.mocked(pm().obs.diagnostics).mockResolvedValue({ ...base, errors });
    const { user } = renderWithIdx(<ReportProblem />, { ...diag, client: host() });
    await user.click(screen.getByTestId('report-errors'));
    const list = await screen.findByRole('list', { name: 'Recent errors' });
    expect(within(list).getAllByRole('listitem').length).toBeLessThanOrEqual(OBSERVABILITY.errors.maxRecords);
    expect(within(list).getAllByRole('listitem').length).toBeLessThan(30);
    await user.type(screen.getByRole('searchbox', { name: 'Filter errors' }), 'quota');
    expect(within(screen.getByRole('list', { name: 'Recent errors' })).getAllByRole('listitem')).toHaveLength(1);
    await user.clear(screen.getByRole('searchbox', { name: 'Filter errors' }));
    await user.click(screen.getByRole('button', { name: 'Show all 300 errors' }));
    expect(within(screen.getByRole('list', { name: 'Recent errors' })).getAllByRole('listitem')).toHaveLength(300);
  });
});
