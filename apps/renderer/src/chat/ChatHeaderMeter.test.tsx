import { CHAT_HEADER_METER } from '#config';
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
    expect(meter).toHaveTextContent('Weekly');
    expect(meter).toHaveTextContent('42%');
    expect(meter).toHaveTextContent('5-hour');
    expect(meter).toHaveTextContent('18%');
    expect(meter).toHaveTextContent(CHAT_HEADER_METER.context);
    expect(meter).toHaveTextContent('22%');
    expect(meter.textContent?.indexOf('Weekly')).toBeLessThan(meter.textContent!.indexOf('5-hour'));
    expect(meter.textContent?.indexOf('5-hour')).toBeLessThan(meter.textContent!.indexOf(CHAT_HEADER_METER.context));
    expect(meter).not.toHaveTextContent(/credit/i);
    expect(meter.className).not.toMatch(/animate|transition/);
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
});
