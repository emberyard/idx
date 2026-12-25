import { act, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { LIMIT_CARD, LIMIT_REACHED } from '#config';
import { NoticeRow } from '../chat/AgentActivity';
import { AgentsBlock } from '../agentruns/AgentsBlock';
import { entryOfRun } from '../agentruns/roster';
import { RowDetail } from '../info/RowDetail';
import { runOf } from '../agentruns/runs';
import type { AccountUsage, Message } from '../host/rpc';
import { Composer } from '../composer/Composer';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { usePrefs, DEFAULT_PREFS } from '../theme/prefs';
import { LimitReached } from './LimitReached';
import { chatReach, isLimitText, nameFromText, reachFromUsage, reminderKey, switchTargets, useLimitReminders, useLimitTip, whenText } from './limit';
import { useAccountMeta } from './meta';
import { tipOf } from '../test/tooltip';

const C = LIMIT_REACHED.copy;
const HOUR = 3_600_000;
const personal = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });
const work = makeProfile({ id: 'work', label: 'Work', kind: 'claude-subscription' });
const aws = makeProfile({ id: 'aws', label: 'AWS', kind: 'claude-bedrock', metered: true });
const gem = makeProfile({ id: 'gem', label: 'Gem', provider: 'gemini', kind: 'gemini-google' });
const agy = makeProfile({ id: 'agy', label: 'Agy', provider: 'gemini', kind: 'antigravity-google' });
const usage = (windows: AccountUsage['windows'], id = 'personal'): AccountUsage => ({ accountId: id, windows, updatedAt: Date.now() });
const weekly = (resetsAt: number) => usage([{ id: 'five_hour', percent: 40, resetsAt: resetsAt - 3 * 24 * HOUR }, { id: 'seven_day', percent: 100, status: 'rejected', resetsAt }]);
const rejected = (title: string, resetsAt?: number): Message => makeMessage({ id: 'l1', sessionId: 's1', role: 'system', ts: 3, parts: [{ type: 'notice', kind: 'limit', title, limitStatus: 'rejected', tone: 'error', ...(resetsAt !== undefined ? { resetsAt } : {}) }] });
const base = (profiles = [personal], messages: Message[] = []) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'finance', kind: 'repo', path: '/Users/r/finance' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'personal', providerSessionId: 'prov' }) },
  profiles, messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi')] }), ...messages] },
});
const setUsage = (u: AccountUsage) => act(() => useAccountMeta.setState((s) => ({ usage: { ...s.usage, [u.accountId]: u } })));

beforeEach(() => {
  act(() => { useAccountMeta.setState({ usage: {}, details: {}, loaded: true }); useLimitReminders.setState({ at: {} }); usePrefs.getState().update({ ...DEFAULT_PREFS }); });
});

describe('ticket 314: the limit state from what the agent reported', () => {
  it('the weekly limit that blocks longest wins; a window past its reset, or below the limit, does not count', () => {
    const at = Date.now() + 2 * 24 * HOUR;
    expect(reachFromUsage(weekly(at))).toEqual({ windowId: 'seven_day', name: 'Weekly', resetsAt: at });
    expect(reachFromUsage(usage([{ id: 'five_hour', percent: 100, status: 'rejected', resetsAt: Date.now() + HOUR }, { id: 'seven_day', percent: 100, status: 'rejected', resetsAt: at }]))?.name).toBe('Weekly');
    expect(reachFromUsage(usage([{ id: 'seven_day', percent: 100, status: 'rejected', resetsAt: Date.now() - 1 }]))).toBeNull();
    expect(reachFromUsage(usage([{ id: 'seven_day', percent: 70 }]))).toBeNull();
    expect(chatReach(undefined, [rejected('Usage limit reached · weekly limit', Date.now() + HOUR)])).toMatchObject({ name: 'Weekly' });
    expect(chatReach(undefined, [rejected('Usage limit reached · 5-hour limit', Date.now() - 5)])).toBeNull();
  });
  it('names the window in plain words and reads a limit message; the reset time is a clock with the day ("Today 15:30", "Sun 25 Oct 15:30")', () => {
    expect([nameFromText('Usage limit reached · 5-hour limit'), nameFromText('weekly Opus limit'), nameFromText('x')]).toEqual(['5-hour', 'Weekly Opus', 'Usage']);
    expect(isLimitText("You've hit your limit · resets 3pm")).toBe(true);
    expect(isLimitText("You've hit your usage limit. Try again in 4 days 2 hours 46 minutes.")).toBe(true);
    expect(isLimitText("You've used 85% of your session limit · resets 3:45pm")).toBe(false);
    expect(isLimitText('429 Too Many Requests')).toBe(false);
    expect(isLimitText('Exit code 1')).toBe(false);
    const now = new Date(2026, 9, 18, 10, 0).getTime();
    expect(whenText(new Date(2026, 9, 18, 15, 30).getTime(), now)).toBe('Today 15:30');
    expect(whenText(new Date(2026, 9, 21, 15, 30).getTime(), now)).toBe('Wed 15:30');
    expect(whenText(new Date(2026, 9, 25, 15, 30).getTime(), now)).toBe('Sun 25 Oct 15:30');
    // ticket 389 (K8): past a week the date is named, so "Mon" on a Monday is not ambiguous
    expect(whenText(now + 8 * 86_400_000, now)).toMatch(/^[A-Z][a-z]{2},? \d{1,2} [A-Z][a-z]{2}|^[A-Z][a-z]{2},? [A-Z][a-z]{2} \d{1,2}/);
  });
  it('switch targets: another sign-in of the same agent only; never a metered key, never Antigravity for Gemini', () => {
    expect(switchTargets([personal, work, aws, gem], personal, true).map((p) => p.id)).toEqual(['work']);
    expect(switchTargets([personal, work, aws], personal).map((p) => p.id)).toEqual(['work', 'aws']);
    expect(switchTargets([gem, agy], gem).map((p) => p.id)).toEqual([]);
    expect(switchTargets([personal], personal, true)).toEqual([]);
  });
});

describe('ticket 314: the strip above the composer', () => {
  const at = Date.now() + 2 * 24 * HOUR;
  it('says which limit, which account and when it resets, calmly (no alarm role or error colour)', () => {
    renderWithIdx(<LimitReached sessionId="s1" />, { state: base() });
    expect(screen.queryByTestId('limit-banner')).toBeNull(); // nothing reached
    setUsage(weekly(at));
    const banner = screen.getByTestId('limit-banner');
    expect(screen.getByTestId('limit-title')).toHaveTextContent('Limit reached');
    expect(screen.getByTestId('limit-line')).toHaveTextContent(`Claude · Personal, this week. Resets ${whenText(at)}.`);
    // R2-15 / RM-65: a plain banner (no tinted fill, no left bar); the title is the limit and its reset time, never red.
    expect(screen.getByTestId('limit-next')).toHaveTextContent(C.next(whenText(at)));
    expect(banner.innerHTML).not.toMatch(/border-l-2|bg-attn-surface|border-attn-border/);
    expect(banner.className).not.toMatch(/error|destructive|red/);
    expect(banner.querySelector('[role="alert"]')).toBeNull();
  });
  it('clears itself once the reset time passes', () => {
    renderWithIdx(<LimitReached sessionId="s1" />, { state: base([personal], [rejected('Usage limit reached · weekly limit', Date.now() + 60_000)]) });
    expect(screen.getByTestId('limit-banner')).toBeInTheDocument();
    renderWithIdx(<LimitReached sessionId="s1" />, { state: base([personal], [rejected('Usage limit reached · weekly limit', Date.now() - 1)]) });
    expect(screen.getAllByTestId('limit-banner')).toHaveLength(1); // only the first render's strip: the second one has already reset
  });
  it('offers Switch account only when another sign-in exists, and it is the user\'s own pick (nothing switches by itself)', async () => {
    setUsage(weekly(at));
    const one = renderWithIdx(<LimitReached sessionId="s1" />, { state: base([personal, aws, gem]) });
    await one.user.click(screen.getByTestId('limit-more'));
    expect(screen.queryByRole('menuitem', { name: new RegExp(C.switchAccount) })).toBeNull();
    one.unmount();
    const client = createFakeHost();
    const { user } = renderWithIdx(<LimitReached sessionId="s1" />, { client, state: base([personal, work]) });
    await user.click(screen.getByTestId('limit-more'));
    await user.click(screen.getByRole('menuitem', { name: new RegExp(C.switchAccount) }));
    expect(client.calls.some((c) => c.method === 'session.setAccount')).toBe(false);
    expect(screen.getByRole('menuitem', { name: /Work/ })).toBeInTheDocument();
  });
  it('Wait: notify me is off until pressed, then sets one reminder for the reset time and can be cancelled', async () => {
    setUsage(weekly(at));
    const { user } = renderWithIdx(<LimitReached sessionId="s1" />, { state: base() });
    expect(pm().setReminder).not.toHaveBeenCalled();
    const tell = async () => { await user.click(screen.getByTestId('limit-more')); return screen.getByRole('menuitemcheckbox', { name: new RegExp(LIMIT_CARD.copy.whenTell) }); };
    await user.click(await tell());
    expect(pm().setReminder).toHaveBeenCalledWith({ key: reminderKey('personal'), at, title: C.notifyTitle('Personal'), body: C.notifyBody('Weekly'), projectId: 'p1', sessionId: 's1' });
    await waitFor(() => expect(screen.getByTestId('limit-line')).toHaveTextContent(C.waiting(whenText(at)))); // the card itself says the reminder is set
    const on = await tell();
    expect(on).toHaveAttribute('aria-checked', 'true');
    await user.click(on); // picking it again cancels the reminder
    expect(pm().cancelReminder).toHaveBeenCalledWith(reminderKey('personal'));
    expect(screen.getByTestId('limit-line')).not.toHaveTextContent(C.waiting(whenText(at)));
  });
  it('Open usage settings opens Claude\'s usage page through the link rules (default browser when no panel)', async () => {
    setUsage(weekly(at));
    const { user } = renderWithIdx(<LimitReached sessionId="s1" />, { state: base() });
    await user.click(screen.getByTestId('limit-more'));
    await user.click(screen.getByRole('menuitem', { name: C.openUsage }));
    expect(pm().openExternal).toHaveBeenCalledWith(LIMIT_REACHED.usageUrl);
  });
  it('the message box keeps working and shows a quiet hint; the sidebar tooltip names the limit', async () => {
    setUsage(weekly(at));
    renderWithIdx(<Composer />, { state: base() });
    const box = screen.getByRole('textbox', { name: 'Message' });
    expect(box).toHaveAttribute('placeholder', C.hint(whenText(at)));
    expect(box).not.toBeDisabled();
    function Tip() { return <span data-testid="tip">{useLimitTip('personal') ?? 'none'}</span>; }
    renderWithIdx(<Tip />);
    expect(screen.getByTestId('tip')).toHaveTextContent(`Weekly limit reached · resets ${whenText(at)}`);
  });
});

describe('ticket 314: work that stopped on a limit is reported once, with a manual Resume', () => {
  it('the limit notice reads "Stopped: weekly limit"; before the reset it says when you can resume, after it Resume sends one message', async () => {
    const soon = Date.now() + HOUR;
    const part = { type: 'notice', kind: 'limit', title: 'Usage limit reached · weekly limit', limitStatus: 'rejected', tone: 'error', resetsAt: soon } as never;
    renderWithIdx(<NoticeRow id="l1" part={part} sessionId="s1" />, { state: base([personal], [rejected('Usage limit reached · weekly limit', soon)]) });
    // IDX-1328: the one line the limit leaves in the chat says the reset time too.
    expect(screen.getByText(`Stopped at the weekly limit · resets ${whenText(soon)}`)).toBeInTheDocument();
    expect(screen.queryByTestId('limit-resume-after')).toBeNull();
    expect(screen.queryByRole('button', { name: C.resume })).toBeNull();
  });
  it('after the reset the chat\'s newest stop offers Resume, and it only sends when pressed', async () => {
    const past = Date.now() - 1000;
    const part = { type: 'notice', kind: 'limit', title: 'Usage limit reached · weekly limit', limitStatus: 'rejected', tone: 'error', resetsAt: past } as never;
    const client = createFakeHost();
    const { user } = renderWithIdx(<NoticeRow id="l1" part={part} sessionId="s1" />, { client, state: base([personal], [rejected('Usage limit reached · weekly limit', past)]) });
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    await user.click(screen.getByRole('button', { name: C.resume }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'session.send')).toHaveLength(1));
  });
  it('a sub-agent that died on the limit says Stopped, not Failed, and offers Resume', () => {
    const call = { id: 'toolu_A', name: 'Agent', input: { description: 'Sweep', subagent_type: 'Explore' }, output: "You've hit your weekly limit · resets Sun 3:30 PM", isError: true };
    const item = { kind: 'agent', id: 'agent:toolu_A', call, task: null, steps: [], live: false } as never;
    const { container } = renderWithIdx(<AgentsBlock sessionId="s1" items={[item]} />, { state: base() });
    expect(container.querySelector('[data-run-row]')).toHaveAttribute('data-run-state', 'stopped');
    expect(container.querySelector('[data-run-line]')).toHaveTextContent('Stopped at the weekly limit');
    expect(container.textContent).not.toContain('Failed');
    // The opened run says it plainly, with Resume beside it.
    const opened = renderWithIdx(<RowDetail e={entryOfRun(runOf(item, 0), { session: undefined, profiles: [], now: 0 })} jobs={[]} sessionId="s1" projectId="p1" at={0} />, { state: base() });
    expect(opened.container.querySelector('[data-run-reason="limit"]')).toHaveTextContent('Stopped at the weekly limit');
    expect(opened.container.querySelector('[data-action="resume"]')).not.toBeNull();
  });
});
