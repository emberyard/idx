import { act, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { PlanUsageChip } from './PlanUsageChip';
import { LimitReached } from './LimitReached';
import { chatReach, reachFromUsage, settleUsage } from './limit';
import { isReached, limitWhy, usageGlance, whenText, resetText } from './meta';
import { stripAccounts } from '../usage/stripModel';
import type { AccountUsage, Message } from '../host/rpc';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useAccountMeta } from './meta';

const H = 3_600_000;
const NOW = Date.now();
const win = (w: Partial<AccountUsage['windows'][number]> & { id: string }) => w;
const usage = (windows: AccountUsage['windows'], updatedAt = NOW): AccountUsage => ({ accountId: 'personal', windows, updatedAt });
const personal = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });

/** ticket 364: the table of real-shaped windows (as the host stores them) -> the one strict answer. */
describe('ticket 364: "limit reached" only on a standing, genuine rejection for this account and model', () => {
  const rej = (id: string, extra: object = {}) => win({ id, status: 'rejected', statusAt: NOW - H, resetsAt: NOW + 24 * H, ...extra });
  const table: Array<[string, AccountUsage['windows'], string | undefined, boolean]> = [
    ['allowed with utilization', [win({ id: 'seven_day', percent: 42, status: 'allowed', resetsAt: NOW + 24 * H })], undefined, false],
    ['allowed_warning at 85%', [win({ id: 'seven_day', percent: 85, status: 'allowed_warning', resetsAt: NOW + 24 * H })], undefined, false],
    ['99.6% shown as 100%, status allowed', [win({ id: 'seven_day', percent: 100, status: 'allowed', resetsAt: NOW + 24 * H })], undefined, false],
    ['100% with no verdict at all', [win({ id: 'seven_day', percent: 100, resetsAt: NOW + 24 * H })], undefined, false],
    ['rejected five_hour', [rej('five_hour')], undefined, true],
    ['rejected seven_day', [rej('seven_day')], undefined, true],
    ['rejected, reset time passed', [rej('seven_day', { resetsAt: NOW - 1 })], undefined, false],
    ['rejected, extra usage covers it', [rej('seven_day', { covered: true })], undefined, false],
    ['rejected overage budget (information only)', [rej('overage')], undefined, false],
    ['rejected seven_day_opus, Opus chat', [rej('seven_day_opus')], 'claude-opus-4-7', true],
    ['rejected seven_day_opus, Sonnet chat', [rej('seven_day_opus')], 'claude-sonnet-5', false],
    ['rejected seven_day_opus, unknown model', [rej('seven_day_opus')], undefined, false],
    ['rejected seven_day_sonnet, Sonnet chat', [rej('seven_day_sonnet')], 'claude-sonnet-5', true],
    ['no reset time, reported 5 min ago', [rej('five_hour', { resetsAt: undefined, statusAt: NOW - 300_000 })], undefined, true],
    ['no reset time, reported 2 h ago', [rej('five_hour', { resetsAt: undefined, statusAt: NOW - 2 * H })], undefined, false],
    ['no reset time, legacy (never timestamped)', [rej('five_hour', { resetsAt: undefined, statusAt: undefined })], undefined, false],
  ];
  it.each(table)('%s', (_n, windows, model, reached) => {
    expect(reachFromUsage(usage(windows), NOW, model) !== null).toBe(reached);
    expect(usageGlance(usage(windows), NOW, model)?.tone === 'reached').toBe(reached);
    expect(windows.some((w) => isReached(w, NOW, model))).toBe(reached);
  });
  it('a warning is the calm tone, never "reached"', () => {
    expect(usageGlance(usage([win({ id: 'seven_day', percent: 85, status: 'allowed_warning', resetsAt: NOW + 24 * H })]), NOW)?.tone).toBe('approaching');
    expect(usageGlance(usage([win({ id: 'seven_day', percent: 30, status: 'allowed', resetsAt: NOW + 24 * H })]), NOW)?.tone).toBe('ok');
  });
  it('account scope: one account\'s rejection is not another\'s (state is read per account)', () => {
    expect(reachFromUsage(usage([rej('seven_day')]), NOW)).not.toBeNull();
    expect(reachFromUsage({ ...usage([]), accountId: 'work' }, NOW)).toBeNull();
    expect(reachFromUsage(undefined, NOW)).toBeNull();
  });
});

describe('ticket 364: a real answer after a rejection clears it (the screenshot: weekly strip over a chat that is clearly answering)', () => {
  const reply = (ts: number, text = 'Here is the plan'): Message => makeMessage({ id: `a${ts}`, sessionId: 's1', role: 'assistant', ts, parts: [textPart(text)] });
  const stale = usage([win({ id: 'seven_day', status: 'rejected', resetsAt: NOW + 5 * 24 * H })], NOW - 3 * 24 * H);
  it('a newer good assistant turn clears the rejection; the CLI\'s own limit reply does not', () => {
    expect(chatReach(stale, [], NOW)).not.toBeNull();
    expect(chatReach(stale, [reply(NOW - 1000)], NOW)).toBeNull();
    expect(chatReach(stale, [reply(NOW - 1000, "You've hit your limit · resets 3pm")], NOW)).not.toBeNull();
    expect(chatReach(stale, [reply(NOW - 4 * 24 * H)], NOW)).not.toBeNull();
  });
  it('settleUsage only touches rejected windows older than the good turn', () => {
    const s = settleUsage(stale, [reply(NOW - 1000)])!;
    expect(s.windows[0]!.status).toBe('allowed');
    expect(settleUsage(usage([win({ id: 'seven_day', percent: 85, status: 'allowed_warning' })]), [reply(NOW)])!.windows[0]!.status).toBe('allowed_warning');
  });
  it('a transcript notice stops speaking once the account reports anything newer', () => {
    const notice = makeMessage({ id: 'n', sessionId: 's1', role: 'system', ts: NOW - 2 * H, parts: [{ type: 'notice', kind: 'limit', title: 'Usage limit reached · weekly limit', limitStatus: 'rejected', tone: 'error', resetsAt: NOW + 24 * H }] });
    expect(chatReach(undefined, [notice], NOW)).not.toBeNull();
    expect(chatReach(usage([], NOW - H), [notice], NOW)).toBeNull();
    expect(chatReach(usage([], NOW - 3 * H), [notice], NOW)).not.toBeNull();
  });
});

describe('ticket 364: one reset-time format, one source of state for strip, placeholder and chip', () => {
  it('reset times use the same words everywhere', () => {
    const at = NOW + 3 * 24 * H;
    expect(resetText(at, NOW)).toBe(whenText(at, NOW));
  });
  const state = (u: AccountUsage, messages: Message[] = []) => ({
    activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1', name: 'fit', kind: 'repo', path: '/x/fit' }) },
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'personal', providerSessionId: 'prov' }) }, profiles: [personal],
    messages: { s1: messages },
  });
  beforeEach(() => { act(() => useAccountMeta.setState({ usage: {}, details: {}, loaded: true })); });
  it('stale persisted rejection + a fresh reply: no strip and no red chip; without the reply: both', () => {
    const stale = usage([win({ id: 'seven_day', percent: 100, status: 'rejected', resetsAt: NOW + 5 * 24 * H })], NOW - 3 * 24 * H);
    act(() => useAccountMeta.setState({ usage: { personal: stale } }));
    const a = renderWithIdx(<><LimitReached sessionId="s1" /><PlanUsageChip profileId="personal" sessionId="s1" /></>, { state: state(stale, [makeMessage({ id: 'a', sessionId: 's1', role: 'assistant', ts: NOW - 500, parts: [textPart('hello')] })]) });
    expect(screen.queryByTestId('limit-banner')).toBeNull();
    expect(screen.getByTestId('plan-usage')).toHaveAttribute('data-tone', 'approaching');
    a.unmount();
    renderWithIdx(<><LimitReached sessionId="s1" /><PlanUsageChip profileId="personal" sessionId="s1" /></>, { state: state(stale) });
    expect(screen.getByTestId('limit-banner')).toBeInTheDocument();
    expect(screen.getByTestId('plan-usage')).toHaveAttribute('data-tone', 'reached');
  });
  it('a warning shows the calm chip with the hint, no strip', () => {
    const warn = usage([win({ id: 'seven_day', percent: 85, status: 'allowed_warning', resetsAt: NOW + 2 * 24 * H })]);
    act(() => useAccountMeta.setState({ usage: { personal: warn } }));
    renderWithIdx(<><LimitReached sessionId="s1" /><PlanUsageChip profileId="personal" sessionId="s1" /></>, { state: state(warn) });
    expect(screen.queryByTestId('limit-banner')).toBeNull();
    expect(screen.getByTestId('plan-usage')).toHaveAccessibleName(/15% left of this week's limit · resets/);
  });
});

describe('ticket 364: the transcript notice follows the same scope rule', () => {
  const note = (title: string): Message => makeMessage({ id: 'n', sessionId: 's1', role: 'system', ts: NOW - 1000, parts: [{ type: 'notice', kind: 'limit', title, limitStatus: 'rejected', tone: 'error', resetsAt: NOW + H }] });
  it('Opus-only and extra-usage rejections do not read as a block for another model', () => {
    expect(chatReach(undefined, [note('Usage limit reached · weekly Opus limit')], NOW, 'claude-sonnet-5')).toBeNull();
    expect(chatReach(undefined, [note('Usage limit reached · weekly Opus limit')], NOW, 'claude-opus-4-7')).not.toBeNull();
    expect(chatReach(undefined, [note('Usage limit reached · extra usage')], NOW, 'claude-opus-4-7')).toBeNull();
    expect(chatReach(undefined, [note('Usage limit reached · weekly limit')], NOW, null)).not.toBeNull();
  });
});

/** ticket 370: "why am I seeing this", in the chip tooltip and Diagnostics: the source, the event time and the reset. */
describe('ticket 370: limitWhy explains a shown limit in one line', () => {
  it('names the source, when Claude said it and the reset; undefined when nothing is shown', () => {
    const w = win({ id: 'seven_day', status: 'rejected', statusAt: NOW - H, resetsAt: NOW + 24 * H });
    const why = limitWhy(usage([w]), NOW);
    expect(why).toContain('Claude reported');
    expect(why).toContain('seven_day');
    expect(why).toContain('rejected');
    expect(why).toContain('resets');
    expect(limitWhy(usage([win({ id: 'seven_day', percent: 40, status: 'allowed', resetsAt: NOW + H })]), NOW)).toBeUndefined();
    expect(limitWhy(undefined, NOW)).toBeUndefined();
  });
  it('the Home composer chip carries it in its tooltip', () => {
    useAccountMeta.setState({ usage: { personal: usage([win({ id: 'seven_day', status: 'rejected', statusAt: NOW - H, resetsAt: NOW + 24 * H })]) } });
    renderWithIdx(<PlanUsageChip profileId="personal" />, { state: { profiles: [personal] } });
    expect(screen.getByTestId('plan-usage').getAttribute('title')).toContain('Claude reported');
  });
});

/** ticket 1547: Claude stores two weekly windows (`seven_day` and `seven_day_overage_included`); the second is hidden everywhere, so "This week" is listed once. */
describe('ticket 1547: one "This week" per account', () => {
  it('the glance and the Activity window list drop the hidden weekly window', () => {
    const windows = [
      win({ id: 'seven_day', percent: 81, status: 'allowed', resetsAt: NOW + 24 * H }),
      win({ id: 'seven_day_overage_included', percent: 13, status: 'allowed', resetsAt: NOW + 24 * H + 1000 }),
      win({ id: 'seven_day_model_fable', percent: 20, status: 'allowed', resetsAt: NOW + 24 * H }),
    ];
    expect(usageGlance(usage(windows), NOW)?.windows.map((w) => w.id)).toEqual(['seven_day', 'seven_day_model_fable']);
    const accounts = stripAccounts([personal], { personal: usage(windows) }, {}, NOW);
    expect(accounts[0]?.windows.map((w) => w.label).filter((l) => l === 'This week')).toHaveLength(1);
  });
});
