import { getPreloadMock as pm } from '../test/preloadMock';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { GEMINI_CLI, OBSERVABILITY } from '#config';
import type { MenuCommand } from '../host/preload';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';
import { ToastViewport } from '../ui';
import { useGlobalShortcuts } from '../app/useGlobalShortcuts';
import { ErrorBoundary } from '../app/ErrorBoundary';
import { ReportIssueDialog } from '../obs/ReportIssueDialog';
import { installGlobalErrorHandlers, useCrashProbe } from '../obs/obs';

const today = new Date();
const day = (offset: number) => { const d = new Date(today); d.setDate(d.getDate() - offset); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const host = () => createFakeHost({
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
});
const diag = { state: { view: 'settings' as const, settingsSection: 'diagnostics' as const } };

describe('Settings ▸ Diagnostics (ticket 67)', () => {
  it('shows versions, health, budgets with measured values, disk use, your week and recent errors', async () => {
    const { user } = renderWithIdx(<><SettingsNav /><SettingsView /></>, { ...diag, client: host() });
    expect(screen.getByRole('heading', { name: 'Diagnostics' })).toBeInTheDocument();
    expect(await screen.findByText('2.1.295')).toBeInTheDocument(); // Claude Code version
    expect(screen.getByText('Not found')).toBeInTheDocument(); // Gemini CLI
    expect(screen.getByText('0.3.296')).toBeInTheDocument(); // SDK
    expect(screen.getByText(/2 running · 1 working · 9 total/)).toBeInTheDocument();
    expect(screen.getByText(/up 1h 0m · 150 MB · pid 11/)).toBeInTheDocument();
    // IDX-73: where children's PATH came from.
    expect(screen.getByText('fallback · /bin/zsh · 10000 ms · timed out')).toBeInTheDocument();
    expect(screen.getByText('/opt/homebrew/bin:/usr/bin:/bin')).toBeInTheDocument();
    // Budgets from config next to the latest measured value.
    expect(screen.getByText(/Budget 100 ms · 4 measured this week, average 40 ms/)).toBeInTheDocument();
    expect(screen.getByText('35 ms')).toBeInTheDocument();
    expect(screen.getByText('730 ms')).toBeInTheDocument(); // startup from main
    // Your week: aggregate counts, Claude vs Gemini split, tools and cost by model.
    const week = screen.getByTestId('your-week');
    expect(within(week).getByText('17')).toBeInTheDocument();
    expect(within(week).getByText('claude 15 · gemini 2')).toBeInTheDocument();
    expect(within(week).getByText('Read 9 · Bash 7')).toBeInTheDocument();
    expect(within(week).getByText('12k in · 3k out · $1.25')).toBeInTheDocument();
    expect(within(week).getByText('6')).toBeInTheDocument();
    // Disk + errors with details.
    expect(screen.getByText('50 MB')).toBeInTheDocument();
    const errs = screen.getByRole('list', { name: 'Recent errors' });
    await user.click(within(errs).getByRole('button', { name: /Background service stopped/ }));
    expect(screen.getByLabelText('Error details').textContent).toContain('pid 11');
    await user.click(screen.getByRole('button', { name: 'Clear errors' }));
    expect(pm().obs.clearErrors).toHaveBeenCalled();
  });

  it('IDX-496: the usage ledger shows its size, switches off, exports and resets (asks once)', async () => {
    let status: { enabled: boolean; rows: number; since: string | null } = { enabled: true, rows: 1234, since: '2026-09-01' };
    const h = host();
    h.handlers['usage.status'] = () => status;
    h.handlers['settings.set'] = (p) => { status = { ...status, enabled: p.usageTracking ?? true }; return { sandboxCleanupDays: 0 }; };
    h.handlers['usage.export'] = () => ({ path: '/Users/x/Downloads/IDX-usage-1.json', rows: 1234 });
    h.handlers['usage.reset'] = () => { status = { ...status, rows: 0, since: null }; return { deleted: 1234 }; };
    const { user } = renderWithIdx(<><SettingsNav /><SettingsView /><ToastViewport /></>, { ...diag, client: h });
    expect(await screen.findByText('1,234 rows saved · since 2026-09-01')).toBeInTheDocument();
    const sw = screen.getByRole('switch', { name: 'Record usage' });
    expect(sw).toBeChecked();
    await user.click(sw);
    expect(h.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ usageTracking: false });
    expect(await screen.findByText(/^Off\. Nothing new is recorded/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Export…' }));
    expect(await screen.findByText('Saved to /Users/x/Downloads/IDX-usage-1.json')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset…' }));
    expect(h.calls.some((c) => c.method === 'usage.reset')).toBe(false); // asks first
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('No rows yet')).toBeInTheDocument();
  });

  it('IDX-709: the daily real-CLI check is Off by default, switches on, and lists the last run per CLI', async () => {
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
    h.handlers['settings.set'] = (p) => { enabled = p.dailyRealCliCheck ?? false; return { sandboxCleanupDays: 0 }; };
    const { user } = renderWithIdx(<><SettingsNav /><SettingsView /></>, { ...diag, client: h });
    const sw = await screen.findByRole('switch', { name: 'Daily real-CLI check' });
    await waitFor(() => { expect(sw).toBeEnabled(); });
    expect(sw).not.toBeChecked();
    expect(within(screen.getByTestId('smoke-claude')).getByText('Answered')).toBeInTheDocument();
    expect(within(screen.getByTestId('smoke-agy')).getByText('Newer than checked: check the harness')).toBeInTheDocument();
    expect(within(screen.getByTestId('smoke-grok')).getByText('Signed out')).toBeInTheDocument();
    expect(within(screen.getByTestId('smoke-cursor')).getByText('Not installed')).toBeInTheDocument();
    expect(screen.getByText('2 of 3 answered')).toBeInTheDocument();
    await user.click(sw);
    expect(h.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ dailyRealCliCheck: true });
    await waitFor(() => { expect(screen.getByRole('switch', { name: 'Daily real-CLI check' })).toBeChecked(); });
  });

  it('IDX-107: a Gemini CLI newer than the verified range gets a calm note; a verified one does not', async () => {
    const withGemini = (version: string) => {
      const h = host();
      return createFakeHost({ ...h.handlers, 'gemini.check': () => ({ found: true, path: '/opt/homebrew/bin/gemini', version, auth: 'api-key', agyFound: false, tried: [] }) });
    };
    const newer = renderWithIdx(<SettingsView />, { ...diag, client: withGemini('0.66.0') });
    const row = await screen.findByTestId('gemini-cli-version');
    expect(within(row).getByText('0.66.0')).toBeInTheDocument();
    expect(within(row).getByText('Newer than checked')).toBeInTheDocument();
    expect(screen.getByText(/Newer than the Gemini CLI versions \S+ was checked with \(up to \d+\.\d+\.\d+\)/)).toBeInTheDocument();
    newer.unmount();
    renderWithIdx(<SettingsView />, { ...diag, client: withGemini(GEMINI_CLI.verified.max) });
    const ok = await screen.findByTestId('gemini-cli-version');
    expect(within(ok).getByText(GEMINI_CLI.verified.max)).toBeInTheDocument();
    expect(within(ok).queryByText('Newer than checked')).toBeNull();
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
    const { user } = renderWithIdx(<><SettingsNav /><SettingsView /></>, { ...diag, client: host() });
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
