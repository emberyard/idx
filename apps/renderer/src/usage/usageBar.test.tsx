import { USAGE_ABSENT, USAGE_BAR, USAGE_SAMPLES, usagePercent } from '#config';
import type { LabRow } from '@idx/protocol/schemas';
import { act, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useAccountMeta } from '../accounts/meta';
import type { AccountUsage } from '../host/rpc';
import { useLabsStore } from '../store/labs';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { sidebarUsageLine, UsageBar } from './UsageBar';
import { UsageStrip } from './UsageStrip';
import { bestNow, checkedText, headlineWindow, headroomOf, headerMeterWindows } from './barModel';
import { setUsagePanelOpen } from './usagePanel';
import { stripAccounts } from './stripModel';

const HOUR = 3_600_000;
const NOW = Date.now();
const profiles = [
  makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' }),
  makeProfile({ id: 'work', label: 'Company', kind: 'claude-subscription' }),
  makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
];
const usage = (id: string, five: number | undefined, week: number | undefined, extra: Partial<AccountUsage> = {}): AccountUsage => ({
  accountId: id, updatedAt: NOW - 5 * 60_000,
  windows: [
    { id: 'five_hour', ...(five !== undefined ? { percent: five } : {}), resetsAt: NOW + 2 * HOUR },
    { id: 'seven_day', ...(week !== undefined ? { percent: week } : {}), resetsAt: NOW + 3 * 24 * HOUR },
  ],
  ...extra,
});
const labRow = (state: LabRow['state']): LabRow => ({ id: USAGE_BAR.labId, name: 'Usage bar', what: 'w', writes: 'Nothing.', since: '0.1.60', ships: 'off', limited: { kind: 'projects' }, state, projects: [], cap: null });
const setLab = (state: LabRow['state']) => useLabsStore.setState({ snapshot: { features: [labRow(state)] }, load: 'ready' });
beforeEach(() => { usePrefs.setState(sanitizePrefs({})); setUsagePanelOpen(false); });
afterEach(() => { useAccountMeta.setState({ details: {}, usage: {}, loaded: false }); useLabsStore.setState({ snapshot: null, load: 'loading' }); setUsagePanelOpen(false); });

// Ticket 1384: a Mac that has only Claude and Gemini. Codex and Grok are listed by the host but not installed: no empty card for them.
describe('usage strip on a Mac without some agents', () => {
  it('leaves out an agent that is not installed and has no reading; one that still has a reading keeps its card', () => {
    const list = [
      makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' }),
      makeProfile({ id: 'cx', label: 'Codex', provider: 'codex' as never, kind: 'codex-default' as never, available: false } as never),
      makeProfile({ id: 'gk', label: 'Grok', provider: 'grok', kind: 'grok-default', available: false } as never),
    ];
    expect(stripAccounts(list, {}, {}, NOW).map((a) => a.id)).toEqual(['personal']);
    expect(stripAccounts(list, { cx: usage('cx', 10, 20) }, {}, NOW).map((a) => a.id)).toContain('cx');
  });
});

describe('IDX-780: cloud credit stays off the headline', () => {
  it('weekly 6% is the headline; the dated 98% credit is named Cloud chat credit and ignored for headroom', () => {
    const thu = NOW + 2 * 24 * HOUR;
    const u: AccountUsage = {
      accountId: 'personal', updatedAt: NOW - 458 * 60_000,
      windows: [
        { id: 'iguana_necktie', percent: 98, resetsAt: thu },
        { id: 'seven_day', percent: 6, resetsAt: NOW + 5 * 24 * HOUR },
        { id: 'usage_credits', percent: 0 },
      ],
    };
    const [row] = stripAccounts(profiles, { personal: u }, {}, NOW);
    expect(row!.windows.map((w) => w.label)).toEqual(['This week', 'Cloud chat credit', 'Usage credits']);
    expect(row!.windows[1]).toMatchObject({ role: 'cloud', short: 'Cloud chat credit', applies: 'Applies to: cloud chats only', tooltip: 'iguana necktie' });
    expect(row!.windows[2]).toMatchObject({ role: 'usage', applies: 'Applies to: any chat past the plan limit' });
    expect(headlineWindow(row!)!.percent).toBe(6);
    expect(headlineWindow(row!)!.short).toBe('Weekly');
    expect(headerMeterWindows(row!).map((w) => w.short)).toEqual(['Weekly']);
    const withHour = stripAccounts(profiles, { personal: usage('personal', 40, 6, { windows: [...u.windows, { id: 'five_hour', percent: 40, resetsAt: NOW + 2 * HOUR }] }) }, {}, NOW)[0]!;
    expect(headerMeterWindows(withHour).map((w) => w.short)).toEqual(['Weekly', '5-hour']);
    // ticket 1267: a model's own weekly window is listed with the model's name and never takes the headline from the account-wide week.
    const model = stripAccounts(profiles, { personal: usage('personal', 40, 6, { windows: [{ id: 'seven_day_model_fable', percent: 90, resetsAt: NOW + 2 * HOUR }, ...u.windows] }) }, {}, NOW)[0]!;
    expect(model.windows.find((w) => w.id === 'seven_day_model_fable')).toMatchObject({ role: 'weekly', short: 'Fable' });
    expect(model.windows.find((w) => w.id === 'seven_day_model_fable')!.label).toMatch(/Fable/);
    expect(headlineWindow(model)!.id).toBe('seven_day');
    expect(headerMeterWindows(model).map((w) => w.id)).toEqual(['seven_day']);
    expect(headerMeterWindows(withHour).some((w) => w.role === 'cloud' || w.role === 'usage')).toBe(false);
    expect(headroomOf(row!)).toMatchObject({ free: 94, window: { role: 'weekly', percent: 6 } });
  });
});

describe('IDX-747: Best now', () => {
  const accts = (a: AccountUsage[]) => stripAccounts(profiles, Object.fromEntries(a.map((u) => [u.accountId, u])), {}, NOW);
  it('names the account with the most room and when a blocked one frees; nothing with fewer than two readings', () => {
    expect(bestNow(accts([usage('personal', 93, 61), usage('work', 18, 10)]), NOW)).toBe('Best now: Company (82% free in 5-hour)');
    const blocked = usage('personal', 100, 61, { windows: [{ id: 'five_hour', percent: 100, status: 'rejected', statusAt: NOW - 60_000, resetsAt: NOW + HOUR }] });
    expect(bestNow(accts([blocked, usage('work', 18, 10)]), NOW)).toMatch(/^Best now: Company \(82% free in 5-hour\)\. Personal frees /);
    expect(bestNow(accts([usage('work', 18, 10)]), NOW)).toBeUndefined();
    expect(bestNow(accts([usage('personal', undefined, undefined), usage('work', 18, 10)]), NOW)).toBeUndefined(); // an unread account is not "full" or "empty"
  });
  it('says nothing when every account is out', () => {
    const out = (id: string) => usage(id, 100, 100, { windows: [{ id: 'five_hour', percent: 100, status: 'rejected', statusAt: NOW - 1000, resetsAt: NOW + HOUR }] });
    expect(bestNow(accts([out('personal'), out('work')]), NOW)).toBeUndefined();
  });
  it('checked text: never recorded is "Not checked yet", otherwise minutes', () => {
    expect(checkedText(undefined, NOW)).toBe(USAGE_BAR.copy.notChecked);
    expect(checkedText(NOW - 2 * 60_000, NOW)).toBe('Checked 2 min ago');
    expect(checkedText(NOW - 5_000, NOW)).toBe('Checked just now');
  });
});

describe('IDX-747: the usage bar', () => {
  const seed = () => useAccountMeta.setState({
    usage: { personal: usage('personal', 93, 61, { check: { at: NOW - 2 * 60_000, source: 'sdk-usage', basis: 'measured', ok: true } }), work: usage('work', 18, 10) },
    details: { gemini: { plan: 'Google' } as never },
  });
  it('is always on: the bar is the readout and the strip never renders, even when a snapshot says the lab is off', () => {
    seed();
    setLab('off');
    renderWithIdx(<><UsageBar /><UsageStrip place="sidebar" /></>, { state: { profiles } });
    expect(screen.getByTestId('thin-usage-bar')).toBeTruthy();
    expect(screen.queryByTestId('usage-strip')).toBeNull();
  });
  it('one line: each reported account with its weekly limit, percent, reset, "Checked N min ago" and Re-check all; the small bar fills with what is left and carries no pace mark', () => {
    seed(); setLab('on');
    renderWithIdx(<UsageBar />, { state: { profiles } });
    const bar = screen.getByTestId('thin-usage-bar');
    const personal = within(bar).getByText('Personal').closest('[data-bar-account]') as HTMLElement;
    expect(personal).toHaveTextContent('39% left');
    // The one limit bar: fill = what is USED (61%); the even-pace mark lives only on Activity, where its hover words fit.
    expect(within(personal).getByTestId('usage-bar-meter')).toHaveAttribute('data-used', '61');
    expect(within(personal).queryByTestId('usage-bar-even-pace')).toBeNull();
    // ticket 925: a CLI with no plan window to report is not on the bar (the panel says how to check it).
    expect(bar).not.toHaveTextContent('Gemini');
    expect(within(bar).queryByTestId('usage-bar-absent')).toBeNull();
    expect(within(bar).getByTestId('usage-bar-checked')).toHaveTextContent('Checked 2 min ago');
    expect(within(bar).queryByRole('button', { name: 'Re-check all' })).toBeNull();
  });
  it('allowed 0.996 renders no Limit word; a rejected window does', () => {
    const shown = usagePercent(0.996);
    expect(shown).toBe(100);
    const week = (status: 'allowed' | 'rejected'): AccountUsage => ({
      accountId: 'personal', updatedAt: NOW,
      windows: [{ id: 'seven_day', percent: shown, status, statusAt: NOW, resetsAt: NOW + 2 * 24 * HOUR }],
    });
    useAccountMeta.setState({ usage: { personal: week('allowed') } });
    setLab('on');
    renderWithIdx(<UsageBar />, { state: { profiles: [profiles[0]!] } });
    const bar = () => screen.getByTestId('thin-usage-bar');
    expect(bar().textContent ?? '').not.toMatch(/\bLimit\b/);
    // Nothing is left, so it LOOKS reached (red, full) but with no refusal it never says "Limit".
    expect(within(bar()).getByRole('meter', { name: 'This week usage' })).toHaveAttribute('data-state', 'reached');
    expect(within(bar()).getByRole('meter', { name: 'This week usage' })).toHaveAttribute('aria-valuetext', '100% used · 0% left');
    act(() => { useAccountMeta.setState({ usage: { personal: week('rejected') } }); });
    expect(within(bar()).getByText('Limit reached')).toBeInTheDocument();
    expect(within(bar()).getByRole('meter', { name: 'This week usage' })).toHaveAttribute('data-state', 'reached');
    expect(within(bar()).getByRole('meter', { name: 'This week usage' })).toHaveAttribute('aria-valuetext', expect.stringMatching(/limit reached/i));
  });
  it('the panel lists every window, Best now, "Not reported by <agent>", and a failed check says why while the old figure stays (never 0)', async () => {
    useAccountMeta.setState({
      usage: {
        personal: usage('personal', 93, undefined, { check: { at: NOW - 60_000, source: 'sdk-usage', basis: 'measured', ok: false, failure: { kind: 'rate_limited', message: USAGE_SAMPLES.copy.failure.rate_limited! } } }),
        work: usage('work', 18, 10),
      },
      details: { gemini: { plan: 'Google' } as never },
    });
    setLab('on');
    const { user } = renderWithIdx(<UsageBar />, { state: { profiles } });
    await user.click(screen.getByRole('button', { name: /Show usage for every account/ }));
    const panel = await screen.findByTestId('usage-bar-panel');
    expect(within(panel).getByTestId('usage-bar-best')).toHaveTextContent('Best now: Company');
    const personal = within(panel).getByText('Personal').closest('section') as HTMLElement;
    expect(within(personal).getByRole('meter', { name: '5-hour window usage' })).toHaveAttribute('aria-valuenow', '93');
    expect(within(personal).queryByRole('meter', { name: 'This week usage' })).toBeNull();
    expect(personal.querySelector('[data-usage-window-name]')?.textContent).toMatch(/5-hour|5h|5 h/i); // N10-81-05: the row names its window
    expect(personal).not.toHaveTextContent('100% left');
    expect(personal).not.toHaveTextContent('Window length not known');
    expect(within(panel).getByTestId('usage-bar-quiet')).toHaveTextContent('1 without limits');
    expect(panel).not.toHaveTextContent(USAGE_ABSENT.noFiveHour);
    expect(panel).not.toHaveTextContent('990 min');
  });
  it('a Grok weekly percent is the line, Gemini stays off the bar, and a weekly-only Claude says the 5-hour window is absent', async () => {
    const grok = makeProfile({ id: 'grok', label: 'Grok work', provider: 'grok', kind: 'grok-default' });
    useAccountMeta.setState({
      usage: {
        personal: { accountId: 'personal', updatedAt: NOW, windows: [{ id: 'seven_day', percent: 12, resetsAt: NOW + 3 * 24 * HOUR }], check: { at: NOW, source: 'sdk-usage', basis: 'measured', ok: true } },
        grok: { accountId: 'grok', updatedAt: NOW, windows: [{ id: 'weekly', percent: 79, resetsAt: NOW + 3 * 24 * HOUR }, { id: 'cursor_models_weekly', percent: 79, resetsAt: NOW + 3 * 24 * HOUR }], check: { at: NOW, source: 'sdk-usage', basis: 'measured', ok: true } },
      },
      details: {},
    });
    setLab('on');
    const { user } = renderWithIdx(<UsageBar />, { state: { profiles: [...profiles, grok] } });
    const bar = screen.getByTestId('thin-usage-bar');
    expect(bar).not.toHaveTextContent(USAGE_BAR.copy.checkFailed);
    expect(bar).toHaveTextContent(USAGE_ABSENT.noFiveHour);
    const grokLine = within(bar).getByText('Grok work').closest('[data-bar-account]') as HTMLElement;
    expect(grokLine).toHaveTextContent('21% left');
    expect(within(bar).queryByTestId('usage-bar-absent')).toBeNull(); // Gemini was never read here: off the bar
    await user.click(screen.getByRole('button', { name: /Show usage for every account/ }));
    const panel = await screen.findByTestId('usage-bar-panel');
    expect(panel).not.toHaveTextContent(USAGE_ABSENT.noFiveHour);
    await user.click(within(panel).getByText('Grok work').closest('button')!);
    expect(panel).toHaveTextContent('Cursor Models');
  });
  it('Re-check per account and for all call the host and show the new figures', async () => {
    seed(); setLab('on');
    const calls: Array<{ accountId?: string }> = [];
    const h = createFakeHost({
      'usage.recheck': (p: { accountId?: string }) => {
        calls.push(p);
        return [{ accountId: 'work', ok: true, check: { at: Date.now(), source: 'sdk-usage', basis: 'measured', ok: true }, usage: usage('work', 18, 33, { check: { at: Date.now(), source: 'sdk-usage', basis: 'measured', ok: true } }) }];
      },
    } as never);
    const { user } = renderWithIdx(<UsageBar />, { state: { profiles }, client: h });
    await user.click(screen.getByRole('button', { name: /Show usage for every account/ }));
    const panel = await screen.findByTestId('usage-bar-panel');
    await act(async () => { await user.click(within(panel).getByRole('button', { name: 'Refresh' })); });
    expect(calls).toEqual([{}]);
    const work = (await screen.findAllByText('Company'))[0]!.closest('[data-bar-account]') as HTMLElement;
    expect(work).toHaveTextContent('67% left');
    expect(panel).not.toHaveTextContent('Refreshes when a chat sends');
    expect(panel).not.toHaveTextContent('next check');
  });
  it('before anything is read the footer is absent', () => {
    setLab('on');
    renderWithIdx(<UsageBar />, { state: { profiles } });
    expect(screen.queryByTestId('thin-usage-bar')).toBeNull();
    expect(screen.queryByText(USAGE_BAR.copy.nothingYet)).toBeNull();
    expect(screen.queryByTestId('usage-bar-checked')).toBeNull();
  });
  it('ticket 925: a failed check names the account once ("Personal unavailable"), never "Personal Usage unavailable for Personal"', () => {
    useAccountMeta.setState({ usage: { personal: { accountId: 'personal', updatedAt: NOW, windows: [], check: { at: NOW, source: 'sdk-usage', basis: 'measured', ok: false, failure: { kind: 'rate_limited', message: USAGE_SAMPLES.copy.failure.rate_limited! } } } }, details: {} });
    setLab('on');
    renderWithIdx(<UsageBar />, { state: { profiles } });
    const item = screen.getByTestId('usage-bar-unavailable');
    expect(item).toHaveTextContent(`Personal${USAGE_BAR.copy.unavailableShort}`);
    expect(item).not.toHaveTextContent(USAGE_BAR.copy.unavailable('Personal'));
  });
  it('two accounts of one assistant read as two lines', () => {
    const rows = stripAccounts(profiles, { personal: usage('personal', 10, 88), work: usage('work', 10, 41) }, { personal: { plan: 'Pro' } as never, work: { plan: 'Max' } as never }, NOW);
    const personal = rows.find((a) => a.id === 'personal')!;
    const work = rows.find((a) => a.id === 'work')!;
    const personalLine = sidebarUsageLine(personal, headlineWindow(personal)!, profiles[0]);
    const workLine = sidebarUsageLine(work, headlineWindow(work)!, profiles[1]);
    expect(personalLine).toBe('Personal · 12% left · this week');
    expect(workLine).toBe('Company · 59% left · this week');
    expect(personalLine).not.toBe(workLine);
  });
  it('ticket 925 + 941: a CLI with no plan limit that the app has read is on the bar as "No plan limit from this agent"; one never read or not installed is not', async () => {
    useAccountMeta.setState({
      usage: { gemini: { accountId: 'gemini', updatedAt: NOW, windows: [], check: { at: NOW, source: 'sdk-usage', basis: 'measured', ok: true } } },
      details: { gemini: { plan: 'Google' } as never },
    });
    setLab('on');
    const { user } = renderWithIdx(<UsageBar />, { state: { profiles } });
    const gemini = within(screen.getByTestId('thin-usage-bar')).getByTestId('usage-bar-absent');
    expect(gemini).toHaveTextContent(`Gemini${USAGE_ABSENT.notReported}`);
    expect(gemini).not.toHaveTextContent('Run:');
    expect(gemini).not.toHaveTextContent(USAGE_BAR.copy.checkFailed);
    await user.click(screen.getByRole('button', { name: /Show usage for every account/ }));
    expect(within(await screen.findByTestId('usage-bar-panel')).getByTestId('usage-bar-quiet')).toHaveTextContent('without limits');
  });
});
