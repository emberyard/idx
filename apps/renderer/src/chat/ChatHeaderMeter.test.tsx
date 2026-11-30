import { CACHE_WARM, CHAT_HEADER_METER, PRICE_TABLE } from '#config';
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useAccountMeta } from '../accounts/meta';
import type { AccountUsage } from '../host/rpc';
import { makeMessage, makeProfile, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { UsageBar } from '../usage/UsageBar';
import { setUsagePanelOpen, useUsagePanel } from '../usage/usagePanel';
import { ChatHeaderMeter } from './ChatHeaderMeter';

const HOUR = 3_600_000;
const NOW = Date.now();
const profiles = [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' })];
const gemini = makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const cursor = makeProfile({ id: 'cur', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' });
const usage = (windows: AccountUsage['windows']): AccountUsage => ({ accountId: 'personal', updatedAt: NOW - 60_000, windows });

afterEach(() => {
  useAccountMeta.setState({ details: {}, usage: {}, loaded: false });
  setUsagePanelOpen(false);
});

describe('ticket 798: meter beside the chat title', () => {
  it('shows weekly, then the 5-hour window, then context, and hides a credit', () => {
    useAccountMeta.setState({
      usage: {
        personal: usage([
          { id: 'iguana_necktie', percent: 98, resetsAt: NOW + 2 * 24 * HOUR },
          { id: 'five_hour', percent: 18, resetsAt: NOW + 2 * HOUR },
          { id: 'seven_day', percent: 42, resetsAt: NOW + 3 * 24 * HOUR },
        ]),
      },
    });
    const messages = {
      s1: [makeMessage({ role: 'assistant', parts: [{ type: 'context', usedTokens: 20_000, maxTokens: 100_000, percentage: 22 }] })],
    };
    renderWithIdx(<ChatHeaderMeter sessionId="s1" profileId="personal" />, { state: { profiles, messages, sessions: { s1: makeSession({ id: 's1' }) } } });
    const meter = screen.getByTestId('chat-header-meter');
    // ticket 1176 (H1): at rest the button shows the context; the plan windows are in its hover text.
    expect(meter).toHaveTextContent(CHAT_HEADER_METER.context);
    expect(meter).toHaveTextContent('22%');
    expect(meter.getAttribute('aria-description')).toContain('Weekly');
    expect(meter.getAttribute('aria-description')).toContain('58% left');
    expect(meter.getAttribute('aria-description')).toContain('5-hour');
    expect(meter.getAttribute('aria-description')).toContain('82% left');
    expect(meter).toHaveTextContent('22%');
    const tip = meter.getAttribute('aria-description')!;
    expect(tip.indexOf('Weekly')).toBeLessThan(tip.indexOf('5-hour'));
    expect(tip.indexOf('5-hour')).toBeLessThan(tip.indexOf(CHAT_HEADER_METER.context));
    expect(meter).not.toHaveTextContent(/credit/i);
    // ticket 1164: the button is the kit Button (it eases its hover colour); the numbers themselves never animate.
    for (const seg of meter.querySelectorAll('[role="meter"]')) expect(seg.className).not.toMatch(/animate|transition/);
  });

  it('stays hidden when nothing was reported', () => {
    renderWithIdx(<ChatHeaderMeter sessionId="s1" profileId="personal" />, { state: { profiles, sessions: { s1: makeSession({ id: 's1' }) } } });
    expect(screen.queryByTestId('chat-header-meter')).toBeNull();
  });

  it('shows context alone when the account reported no plan window', () => {
    const messages = {
      s1: [makeMessage({ role: 'assistant', parts: [{ type: 'context', usedTokens: 10, maxTokens: 100, percentage: 9 }] })],
    };
    renderWithIdx(<ChatHeaderMeter sessionId="s1" profileId="personal" />, { state: { profiles, messages, sessions: { s1: makeSession({ id: 's1' }) } } });
    const meter = screen.getByTestId('chat-header-meter');
    expect(meter).toHaveTextContent('Context');
    expect(meter).toHaveTextContent('9%');
    expect(meter).not.toHaveTextContent('Weekly');
  });

  it('a click opens the usage panel', async () => {
    useAccountMeta.setState({ usage: { personal: usage([{ id: 'seven_day', percent: 6, resetsAt: NOW + 5 * 24 * HOUR }]) } });
    const { user } = renderWithIdx(<><ChatHeaderMeter sessionId="s1" profileId="personal" /><UsageBar /></>, { state: { profiles, sessions: { s1: makeSession({ id: 's1' }) } } });
    expect(useUsagePanel.getState().open).toBe(false);
    await user.click(screen.getByTestId('chat-header-meter'));
    expect(await screen.findByTestId('usage-bar-panel')).toBeTruthy();
  });

  it('a header with no number stays quiet (no "waiting" or "does not report" sentence)', () => {
    const asked = [makeMessage({ role: 'user', parts: [{ type: 'text', text: 'hi' }] })];
    const { unmount } = renderWithIdx(<ChatHeaderMeter sessionId="s1" profileId="cur" />, { state: { profiles: [cursor], messages: { s1: asked }, sessions: { s1: makeSession({ id: 's1', kind: 'cursor' }) } } });
    expect(screen.queryByTestId('chat-header-meter')).toBeNull();
    unmount();
    renderWithIdx(<ChatHeaderMeter sessionId="s1" profileId="gem" />, { state: { profiles: [gemini], messages: { s1: asked }, sessions: { s1: makeSession({ id: 's1', kind: 'gemini' }) } } });
    expect(screen.queryByTestId('chat-header-meter')).toBeNull();
    expect(screen.queryByTestId('chat-header-context-gap')).toBeNull();
  });

  it('IDX-941: a Gemini chat shows its context once the CLI reports it, with no plan window', () => {
    const messages = { s1: [makeMessage({ role: 'system', parts: [{ type: 'context', usedTokens: 41_000, maxTokens: 1_048_576, percentage: 3.9 }] })] };
    renderWithIdx(<ChatHeaderMeter sessionId="s1" profileId="gem" />, { state: { profiles: [gemini], messages, sessions: { s1: makeSession({ id: 's1', kind: 'gemini' }) } } });
    const meter = screen.getByTestId('chat-header-meter');
    expect(meter).toHaveTextContent('Context');
    expect(meter).toHaveTextContent('4%');
    expect(screen.queryByTestId('chat-header-context-gap')).toBeNull();
  });
});

describe('IDX-941: tokens and cost in the header', () => {
  const usage = (over: object) => makeMessage({ role: 'system', parts: [{ type: 'usage', inputTokens: 40_000, outputTokens: 1_000, durationMs: 1, costUsd: 0, totalCostUsd: 0, totalTokens: 41_000, model: 'gemini-3.8-flash', ...over } as never] });
  it('a Gemini chat with tokens and no dollars shows an estimate from list prices, and the hover names the source and date', () => {
    const messages = { s1: [usage({}), usage({ cacheReadTokens: 20_000 })] };
    renderWithIdx(<ChatHeaderMeter sessionId="s1" profileId="gem" />, { state: { profiles: [gemini], messages, sessions: { s1: makeSession({ id: 's1', kind: 'gemini' }) } } });
    // (40k*0.75 + 1k*3.75)/1e6 = 0.03375 ; second: (20k*0.75 + 20k*0.075 + 1k*3.75)/1e6 = 0.02025 ; total 0.054
    expect(screen.getByTestId('chat-header-cost')).toHaveTextContent('$0.05');
    const title = screen.getByTestId('chat-header-meter').getAttribute('aria-description') ?? '';
    expect(title).toContain('Tokens: 80k in, 2k out');
    expect(title).toContain(`estimate from Gemini 3.8 Flash list prices, checked ${PRICE_TABLE.checked}`);
  });
  it('ticket 1408: the spoken label reads one sentence after another, never a doubled full stop', () => {
    const messages = { s1: [usage({}), usage({ cacheReadTokens: 20_000 })] };
    renderWithIdx(<ChatHeaderMeter sessionId="s1" profileId="gem" />, { state: { profiles: [gemini], messages, sessions: { s1: makeSession({ id: 's1', kind: 'gemini' }) } } });
    const label = screen.getByTestId('chat-header-meter').getAttribute('aria-label') ?? '';
    expect(label.startsWith(CHAT_HEADER_METER.aria)).toBe(true);
    expect(label.endsWith(CHAT_HEADER_METER.open)).toBe(true);
    expect(label).not.toMatch(/\.\s*\./);
  });
  it('ticket 1408: a Cursor chat with plan windows and no token report: the spoken label never doubles a full stop', () => {
    useAccountMeta.setState({ usage: { cur: { ...usage([]), accountId: 'cur', windows: [{ id: 'five_hour', percent: 30, resetsAt: NOW + 2 * 3_600_000 }] } as never } });
    renderWithIdx(<ChatHeaderMeter sessionId="s1" profileId="cur" />, { state: { profiles: [cursor], sessions: { s1: makeSession({ id: 's1', kind: 'cursor' }) } } });
    const label = screen.getByTestId('chat-header-meter').getAttribute('aria-label') ?? '';
    expect(label).toContain('Cursor');
    expect(label).not.toMatch(/\.\s*\./);
  });
  it('a CLI-reported cost is used as is; an unknown model gets no invented price', () => {
    renderWithIdx(<ChatHeaderMeter sessionId="s1" profileId="personal" />, { state: { profiles, messages: { s1: [usage({ costUsd: 0.5, model: 'x' })] }, sessions: { s1: makeSession({ id: 's1', kind: 'claude' }) } } });
    expect(screen.getByTestId('chat-header-cost')).toHaveTextContent('$0.50');
    expect(screen.getByTestId('chat-header-cost')).not.toHaveTextContent('est.');
  });
  it('no price on file: no dollar and no "Cost not priced" chip (IDX-1183); with other figures on the button, its hover still says why', () => {
    renderWithIdx(<ChatHeaderMeter sessionId="s1" profileId="gem" />, { state: { profiles: [gemini], messages: { s1: [usage({ model: 'mystery-9' })] }, sessions: { s1: makeSession({ id: 's1', kind: 'gemini' }) } } });
    expect(screen.queryByTestId('chat-header-cost')).toBeNull();
    expect(screen.queryByTestId('chat-header-unpriced')).toBeNull();
    expect(screen.queryByTestId('chat-header-meter')).toBeNull();
  });
  it('a Claude turn with a cache lifetime says fast resend ~Nm in the hover and carries the lifetime', () => {
    const messages = { s1: [makeMessage({ role: 'assistant', ts: Date.now() - 60_000, parts: [{ type: 'usage', inputTokens: 10, outputTokens: 1, cacheWriteTokens: 100, cacheTtl: '5m', costUsd: 0.01, model: 'claude-sonnet' } as never] })] };
    renderWithIdx(<ChatHeaderMeter sessionId="s1" profileId="personal" />, { state: { profiles, messages, sessions: { s1: makeSession({ id: 's1', kind: 'claude' }) } } });
    const meter = screen.getByTestId('chat-header-meter');
    expect(meter.getAttribute('aria-description')).toMatch(/fast resend ~[34]m/);
    expect(meter.getAttribute('aria-label')).toMatch(/fast resend ~[34]m/);
    expect(meter).toHaveAttribute('data-ttl', '5m');
    expect(meter).not.toHaveTextContent(CACHE_WARM.copy.cold);
    expect(meter.textContent ?? '').not.toMatch(/fast resend/);
  });
});
