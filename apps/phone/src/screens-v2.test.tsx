import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { AccountUsage, ChatResult, Profile, Project, Session } from '@idx/protocol/schemas';
import { ConnContext, hrefOf, loadHome, parseRoute } from './app';
import type { Connection } from './connection';
import { ResultDetail } from './parts/ResultDetail';
import { ChatScreen } from './screens/Chat';
import { Home } from './screens/Home';
import { NewChat } from './screens/NewChat';
import { SettingsScreen } from './screens/Settings';
import { UsageScreen } from './screens/Usage';
import { NO_SAFETY, usePhone } from './store';
import { loadV2, nextAction, readTheme, useV2, usageGlanceLine, usageRows } from './v2';

/** IDX-746 P7: the phone's New chat sheet, detailed Result, Usage and Settings (Labs ▸ Phone: new screens). */
const V = PHONE_REMOTE.v2;
const NOW = 1_800_000_000_000;
const profile = (id: string, over: Partial<Profile> = {}): Profile => ({ id, label: `Account ${id}`, provider: 'claude', kind: 'claude-subscription', ...over } as unknown as Profile);
const project = { id: 'p1', name: 'App', path: '/x', kind: 'folder', archived: false, lastOpenedAt: 1 } as unknown as Project;
const session = (id: string, over: Partial<Session> = {}): Session => ({ id, projectId: 'p1', profileId: 'a', kind: 'claude', title: 'Chat', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, ...over } as Session);
const result = (over: Partial<ChatResult> = {}): ChatResult => ({
  sessionId: 'a', projectId: 'p1', replyId: 'r', summaryId: 'sum', spokenSummary: 'Fixed it.', finishedAt: NOW, outcome: 'done',
  files: { count: 2, add: 25, del: 2, list: [{ path: 'a.ts', add: 5, del: 2 }, { path: 'b.ts', add: 20, del: 0 }], diff: true }, workedMs: 42_000, steps: 3,
  detail: { happened: ['Cropped the hero.'], why: ['Faces were cut off.'], notDone: ['Not done: OG image.'], question: null, checks: [{ id: 'tests', label: 'Tests', ok: true }, { id: 'build', label: 'Build', ok: false }] }, ...over,
});
const seed = (over: Partial<ReturnType<typeof usePhone.getState>> = {}) => usePhone.setState({
  conn: 'online', projects: [project], sessions: { a: session('a') }, attention: [], snoozes: [], chats: {}, safety: NO_SAFETY, profiles: [profile('a')], results: {}, catchUp: [], ...over,
});
const withConn = (call: (m: string, p: unknown) => unknown, node: React.ReactNode) => {
  const spy = vi.fn(async (m: string, p: unknown) => (m === 'safety.get' ? null : call(m, p)));
  return { spy, ...render(<ConnContext.Provider value={{ call: spy } as unknown as Connection}>{node}</ConnContext.Provider>) };
};

afterEach(() => {
  cleanup(); window.location.hash = ''; document.documentElement.removeAttribute('data-theme');
  try { window.localStorage.clear(); } catch { /* none */ }
  useV2.setState({ on: false, usage: null, usageAt: null, host: null, quickStart: null, models: {}, theme: 'system' });
});

describe('the switch', () => {
  it('reads On when the Mac says On or omits the finished row; Off, Limited and an older Mac (no labs.get) keep the v1 screens', async () => {
    const row = (state: string) => ({ features: [{ id: V.labId, state }] });
    for (const [answer, on] of [[row('on'), true], [row('off'), false], [row('limited'), false], [{ features: [] }, true], [null, false]] as const) {
      useV2.setState({ on: false });
      await loadV2({ call: async (m: string) => { if (m === 'labs.get') { if (!answer) throw new Error('not found'); return answer; } return { version: '0.1.60', protocol: 1 }; } } as unknown as Connection);
      expect(useV2.getState().on).toBe(on);
    }
    expect(useV2.getState().host).toEqual({ version: '0.1.60', protocol: 1 });
  });

  it('Off: New chat is the old screen, the result is the old card, Home has no new links', async () => {
    seed();
    const { unmount } = withConn(() => ({}), <NewChat projectId="p1" />);
    expect(screen.queryByTestId('new-chat-sheet')).toBeNull();
    expect(screen.getByTestId('start-chat')).toBeTruthy();
    unmount();
    withConn(() => ({}), <Home />);
    expect(screen.queryByTestId('v2-usage')).toBeNull();
  });

  it('routes', () => {
    expect(parseRoute(hrefOf({ name: 'usage' }))).toEqual({ name: 'usage' });
    expect(parseRoute(hrefOf({ name: 'settings' }))).toEqual({ name: 'settings' });
    expect(parseRoute(hrefOf({ name: 'new-chat', projectId: '' }))).toEqual({ name: 'new-chat', projectId: '' });
    expect(parseRoute(hrefOf({ name: 'new-chat', projectId: 'p1' }))).toEqual({ name: 'new-chat', projectId: 'p1' });
  });
});

describe('New chat sheet', () => {
  it('with no projects, and a Mac that lists it, Start uses a chat that is not in a project', async () => {
    useV2.setState({ on: true, checked: true, quickStart: true });
    seed({ projects: [], profiles: [profile('a')], loadedAt: 1, fromCache: false });
    const { spy } = withConn((m) => {
      if (m === 'session.quickStart') return { project: { id: 'q', name: 'chat', quick: true }, session: session('new') };
      return {};
    }, <NewChat projectId="" />);
    const user = userEvent.setup();
    await user.type(screen.getByTestId('first-message'), 'hello from the phone');
    expect((screen.getByTestId('start-chat') as HTMLButtonElement).disabled).toBe(false);
    await user.click(screen.getByTestId('start-chat'));
    await waitFor(() => expect(spy.mock.calls.some(([m]) => m === 'session.quickStart')).toBe(true));
    expect(spy.mock.calls.find(([m]) => m === 'session.quickStart')![1]).toMatchObject({ kind: 'claude', firstPrompt: 'hello from the phone' });
    expect(spy.mock.calls.some(([m]) => m === 'session.create')).toBe(false);
  });

  it('a chat with no project suggests starters that are not about code', async () => {
    useV2.setState({ on: true, checked: true, quickStart: true });
    seed({ projects: [], profiles: [profile('a')], loadedAt: 1, fromCache: false });
    withConn(() => ({}), <NewChat projectId="" />);
    expect(screen.getByTestId('template-plan')).toBeTruthy();
    expect(screen.queryByTestId('template-fix-failing')).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByTestId('template-question'));
    expect((screen.getByTestId('first-message') as HTMLTextAreaElement).value).toBe(V.newChat.templatesNoProject.find((t) => t.id === 'question')!.text);
  });

  it('an older Mac does not offer a chat with no project', async () => {
    useV2.setState({ on: true, checked: true, quickStart: false });
    seed({ projects: [], profiles: [profile('a')], loadedAt: 1, fromCache: false });
    const { spy } = withConn(() => ({}), <NewChat projectId="" />);
    expect(screen.getByTestId('new-chat-update-mac').textContent).toBe(PHONE_WEB.copy.newChatEmpty.updateMac);
    expect(screen.queryByRole('option', { name: 'No project' })).toBeNull();
    // A Mac without the update and no projects must still offer a way forward: no empty select, a New project link.
    expect(screen.queryByTestId('sheet-project')).toBeNull();
    expect(screen.getByTestId('new-chat-new-project').getAttribute('href')).toBe('#/new-project');
    const user = userEvent.setup();
    await user.type(screen.getByTestId('first-message'), 'hello');
    expect((screen.getByTestId('start-chat') as HTMLButtonElement).disabled).toBe(true);
    expect(spy.mock.calls.some(([m]) => m === 'session.quickStart')).toBe(false);
  });

  it('with the new screens off, an empty project never sends a raw field error', async () => {
    useV2.setState({ on: false, checked: true });
    seed({ projects: [], sessions: {}, profiles: [profile('a')], loadedAt: 1, fromCache: false, conn: 'online' });
    const { spy } = withConn(() => { throw new Error('projectId: Required'); }, <NewChat projectId="" />);
    const user = userEvent.setup();
    await user.type(screen.getByTestId('first-message'), 'hello');
    await user.click(screen.getByTestId('start-chat'));
    expect(screen.getByRole('alert').textContent).toBe(PHONE_WEB.copy.newChatEmpty.pickProject);
    expect(spy.mock.calls.some(([m]) => m === 'session.create' || m === 'session.quickStart')).toBe(false);
    const home = withConn(() => ({}), <Home />);
    expect(home.queryByTestId('v2-new-chat')).toBeNull();
    expect(home.queryByTestId('empty-new-chat')).toBeNull();
  });

  it('one sheet: start sends the chosen project, CLI, model and mode; a template fills the box and sends nothing; no Run on agents placeholder', async () => {
    useV2.setState({ on: true });
    seed({ profiles: [profile('a'), profile('g', { provider: 'gemini', kind: 'gemini-google' })] });
    const { spy } = withConn((m) => {
      if (m === 'account.models') return { models: [{ value: 'default', displayName: 'Default', isDefault: true }, { value: 'opus', displayName: 'Opus' }], source: 'cli' };
      if (m === 'session.create') return session('new');
      return {};
    }, <NewChat projectId="p1" />);
    const user = userEvent.setup();
    await screen.findByRole('option', { name: 'Opus (opus)' });
    expect((screen.getByTestId('start-chat') as HTMLButtonElement).disabled).toBe(true); // no prompt yet
    expect(screen.queryByTestId('sheet-agents')).toBeNull();
    await user.click(screen.getByTestId('template-review'));
    const box = screen.getByTestId('first-message') as HTMLTextAreaElement;
    expect(box.value).toBe(V.newChat.templatesList.find((t) => t.id === 'review')!.text);
    expect(spy.mock.calls.some(([m]) => m === 'session.create')).toBe(false);
    await user.selectOptions(screen.getByTestId('sheet-model'), 'opus');
    await user.click(screen.getByTestId('mode-plan'));
    await user.click(screen.getByTestId('start-chat'));
    await waitFor(() => expect(spy.mock.calls.some(([m]) => m === 'session.send')).toBe(true));
    expect(spy.mock.calls.find(([m]) => m === 'session.create')![1]).toEqual({ projectId: 'p1', kind: 'claude', permissionMode: 'plan', profileId: 'a', model: 'opus' });
  });

  it('Bypass is not chosen without the desktop\'s confirmation, and a model list that fails leaves the default', async () => {
    useV2.setState({ on: true });
    seed();
    withConn((m) => { if (m === 'account.models') throw new Error('nope'); return {}; }, <NewChat projectId="p1" />);
    const user = userEvent.setup();
    await screen.findByText(V.newChat.modelsNone);
    await user.click(screen.getByTestId('mode-bypass'));
    expect(screen.getByTestId('bypass-confirm')).toBeTruthy();
    await user.click(screen.getByTestId('bypass-cancel'));
    expect(screen.getByTestId('mode-bypass').getAttribute('aria-pressed')).toBe('false');
  });
});

describe('Result detail', () => {
  it('leads with what happened, why, not done, checks, files and one next action', () => {
    render(<ResultDetail result={result()} loading={false} />);
    expect(screen.getByTestId('result-happened').textContent).toContain('Cropped the hero.');
    expect(screen.getByTestId('result-why').textContent).toContain('Faces were cut off.');
    expect(screen.getByTestId('result-notdone').textContent).toContain('Not done: OG image.');
    expect(screen.getByTestId('result-checks').textContent).toContain(`Tests ${V.result.checkPassed}`);
    expect(screen.getByTestId('result-checks').textContent).toContain(`Build ${V.result.checkFailed}`);
    expect(screen.getByTestId('result-files').textContent).toContain('a.ts');
    expect(screen.getByTestId('see-changes').getAttribute('href')).toBe(hrefOf({ name: 'changes', id: 'a', summaryId: 'sum' }));
  });

  it('a question it ended on is the next action; no detail from the Mac falls back to the short summary', () => {
    const q = result({ detail: { happened: [], why: [], notDone: [], question: 'Change the OG image?', checks: [] } });
    expect(nextAction(q)).toEqual({ kind: 'reply', question: 'Change the OG image?' });
    render(<ResultDetail result={q} loading={false} />);
    expect(screen.getByTestId('result-next').textContent).toContain('Change the OG image?');
    expect(screen.getByTestId('result-checks').textContent).toContain(V.result.checksNone);
    expect(screen.queryByTestId('see-changes')).toBeNull();
    cleanup();
    const bare = result(); delete bare.detail;
    render(<ResultDetail result={bare} loading />);
    expect(screen.getByTestId('result-summary').textContent).toBe('Fixed it.');
    expect(screen.queryByTestId('result-happened')).toBeNull();
    expect(nextAction(result({ files: { count: 0, add: 0, del: 0, list: [], diff: false }, detail: undefined as never }))).toEqual({ kind: 'done' });
  });

  it('the chat asks for the detail only while the switch is On', async () => {
    seed({ chats: { a: { messages: [], pending: [], streaming: {}, loaded: true } } });
    const { spy, unmount } = withConn((m) => (m === 'session.result' ? result() : m === 'session.messages' ? { messages: [], pendingPermissions: [] } : {}), <ChatScreen id="a" />);
    await screen.findByTestId('turn-end-card');
    expect(spy.mock.calls.find(([m]) => m === 'session.result')![1]).toEqual({ id: 'a' });
    unmount();
    useV2.setState({ on: true });
    seed({ chats: { a: { messages: [], pending: [], streaming: {}, loaded: true } } });
    const next = withConn((m) => (m === 'session.result' ? result() : m === 'session.messages' ? { messages: [], pendingPermissions: [] } : {}), <ChatScreen id="a" />);
    await screen.findByTestId('turn-end-card');
    expect(next.spy.mock.calls.find(([m]) => m === 'session.result')![1]).toEqual({ id: 'a', detail: true });
  });
});

describe('Usage', () => {
  const win = (id: string, percent: number | undefined, resetsAt?: number): AccountUsage['windows'][number] => ({ id, ...(percent !== undefined ? { percent } : {}), ...(resetsAt ? { resetsAt } : {}) });

  it('shows what the CLI reported; an account with nothing reported is Unknown, never 0%; a billed account is apart', () => {
    const profiles = [profile('a'), profile('g', { provider: 'gemini', kind: 'gemini-google', label: 'Gem' }), profile('k', { metered: true, label: 'Key' }), profile('x', { provider: 'gemini', kind: 'antigravity-google' })];
    const usage: AccountUsage[] = [{ accountId: 'a', windows: [win('seven_day', 61, NOW + 3 * 86_400_000), win('five_hour', 42.4, NOW + 7_800_000), win('five_hour_old', 90, NOW - 1)], updatedAt: NOW }];
    const rows = usageRows(profiles, usage, NOW);
    expect(rows.map((r) => [r.profile.id, r.kind])).toEqual([['a', 'meters'], ['g', 'unknown'], ['k', 'billed']]); // Antigravity is never listed
    expect(rows[0]!.meters.map((m) => [m.id, m.percent])).toEqual([['seven_day', 61], ['five_hour', 42]]); // the expired window is left out
    expect(rows[1]!.meters).toEqual([]);
    expect(usageGlanceLine(rows)).toContain('39% left');
    expect(usageGlanceLine(usageRows([profile('g')], [], NOW))).toBeNull();
  });

  it('IDX-1534: every window draws the one bar: 91% used is an amber 91-wide fill with "Running low"; reached is a full red bar and no second word; extra windows get bars', async () => {
    seed({ profiles: [profile('a')] });
    const reset = Date.now() + 3_600_000;
    withConn((m) => (m === 'account.usage' ? [{ accountId: 'a', windows: [win('five_hour', 91, reset), win('seven_day', 45, reset), win('seven_day_sonnet', 100, reset)], updatedAt: Date.now() }] : []), <UsageScreen />);
    const meters = await screen.findAllByTestId('usage-meter');
    expect(meters).toHaveLength(3);
    const bar = (i: number) => meters[i]!.querySelector<HTMLElement>('[role="meter"]')!;
    // sorted by share used: the full window first, then 91, then 45
    expect(meters[0]!.getAttribute('data-state')).toBe('reached');
    expect(meters[0]!.textContent).toContain('100% used · 0% left');
    expect(meters[0]!.textContent).not.toMatch(/Running low|Near|Close to the limit/);
    expect(bar(0).querySelector('i')!.style.width).toBe('100%');
    expect(meters[1]!.getAttribute('data-state')).toBe('near');
    expect(meters[1]!.textContent).toContain('91% used · 9% left · Running low');
    expect(bar(1).querySelector('i')!.style.width).toBe('91%');
    expect(meters[2]!.getAttribute('data-state')).toBe('ok');
    expect(bar(2).querySelector('i')!.style.width).toBe('45%');
  });

  it('the screen reads account.usage, says Unknown without a number, and a failing Mac leaves Unknown (not 0%)', async () => {
    seed({ profiles: [profile('a'), profile('g', { provider: 'gemini', kind: 'gemini-google' })] });
    const ok = withConn((m) => (m === 'account.usage' ? [{ accountId: 'a', windows: [win('five_hour', 42, Date.now() + 3_600_000)], updatedAt: Date.now() }] : []), <UsageScreen />);
    await screen.findAllByTestId('usage-meter');
    expect(screen.getByTestId('usage-unknown').textContent).toContain('Unknown');
    expect(document.body.textContent).toContain('42% used · 58% left');
    ok.unmount();
    useV2.setState({ usage: null, usageAt: null });
    withConn((m) => { if (m === 'account.usage') throw new Error('x'); return {}; }, <UsageScreen />);
    await waitFor(() => expect(screen.queryByTestId('usage-meter')).toBeNull());
    expect(document.body.textContent).not.toContain('0%');
  });

  it('the glance names the fullest window across accounts, and nothing when nothing was reported', () => {
    const rows = usageRows([profile('a')], [{ accountId: 'a', windows: [win('five_hour', 42, Date.now() + 3_600_000)], updatedAt: 1 }] as AccountUsage[], Date.now());
    expect(usageGlanceLine(rows)).toContain('58% left');
    expect(usageGlanceLine(usageRows([profile('a')], [], Date.now()))).toBeNull();
  });
});

describe('Settings', () => {
  it('shows the Mac with its version and protocol, this phone\'s alerts, and System default appearance that follows the phone', async () => {
    seed();
    useV2.setState({ on: true, host: { version: '0.1.60', protocol: 1 } });
    withConn((m) => (m === 'phone.alerts.get' ? { subscribed: true, enabled: true } : {}), <SettingsScreen />);
    expect(screen.getByTestId('mac-version').textContent).toBe('0.1.60');
    expect(screen.getByTestId('mac-protocol').textContent).toBe('1');
    expect(screen.getByTestId('mac-status').textContent).toContain(V.settings.online);
    await waitFor(() => expect(screen.getByTestId('settings-alerts').textContent).toContain(V.settings.alertsOn));
    expect(screen.getByTestId('theme-system').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('theme-system').textContent).toBe(PHONE_WEB.copy.themes.system);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('theme-dark'));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(readTheme()).toBe('dark');
    await act(async () => { await user.click(screen.getByTestId('theme-system')); });
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(readTheme()).toBe('system');
  });

  it('a version the Mac did not report reads "Not reported", never a guess', () => {
    seed({ conn: 'offline' });
    withConn(() => ({}), <SettingsScreen />);
    expect(screen.getByTestId('mac-version').textContent).toBe(V.settings.unknownValue);
    expect(screen.getByTestId('mac-status').textContent).toContain(V.settings.offline);
  });

  it('a phone removed on the Mac says "Not paired" here, not "Not reachable right now"', () => {
    seed({ conn: 'unpaired' });
    withConn(() => ({}), <SettingsScreen />);
    expect(screen.getByTestId('mac-status').textContent).toContain(V.settings.notPaired);
    expect(screen.getByTestId('mac-status').textContent).not.toContain(V.settings.offline);
  });
});

// loadHome reads the switch with the rest of Home, and one failing call never blanks it.
it('loadHome also reads the switch', async () => {
  const calls: string[] = [];
  await loadHome({ call: async (m: string) => { calls.push(m); if (m === 'labs.get') return { features: [{ id: V.labId, state: 'on' }] }; if (m === 'host.version') return { version: '0.1.60', protocol: 1 }; if (m === 'safety.get') return null; return m === 'session.results' ? [] : []; } } as unknown as Connection);
  expect(calls).toContain('labs.get');
  expect(useV2.getState().on).toBe(true);
});
