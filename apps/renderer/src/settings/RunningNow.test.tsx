import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CHAT_PROCESSES } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { RunningNow } from './RunningNow';

const MB = 1024 * 1024;
const GB = 1024 * MB;

describe('Settings ▸ Diagnostics ▸ Running now (ticket 157)', () => {
  it('lists each CLI with chat, agent, memory and idle time; Stop frees one; the idle setting moved to General', async () => {
    let stopped: string | null = null;
    const idle = 45;
    const client = createFakeHost({
      'processes.list': () => ({
        processes: [
          { pid: 10, kind: 'claude', sessionId: 's1', title: 'Fix the build', projectName: 'idx', rssBytes: 450 * MB, processCount: 2, startedAt: 1, idleMs: 125_000 },
          { pid: 11, kind: 'gemini', sessionId: 's2', title: 'Plan', projectName: 'site', rssBytes: 390 * MB, processCount: 2, startedAt: 1, idleMs: 0, busy: 'working' },
        ],
        terminals: { count: 3, rssBytes: 30 * MB },
        totalRssBytes: 870 * MB, idleStopMinutes: idle, maxLive: 48,
        budget: { automatic: idle === 45, pressure: 'normal', totalBytes: 192 * GB, availableBytes: 96 * GB, perChatBytes: 470 * MB, maxBytes: 22 * GB },
      }),
      'processes.stop': (p) => { stopped = p.sessionId; return { stopped: true }; },
    });
    const { user } = renderWithIdx(<RunningNow />, { client });
    const panel = await screen.findByTestId('running-now');
    expect(within(panel).getByText('Fix the build')).toBeInTheDocument();
    expect(within(panel).getByText(/Claude · idx · idle 2m 5s · 2 processes/)).toBeInTheDocument();
    expect(within(panel).getByText(/Gemini CLI · site · working/)).toBeInTheDocument();
    expect(within(panel).getByText('450 MB')).toBeInTheDocument();
    expect(within(panel).getByText('Terminal tabs (3)')).toBeInTheDocument();
    expect(screen.getByTestId('running-total')).toHaveTextContent('870 MB');
    expect(within(panel).getByText('Up to 48 chats can stay live on this Mac (using about 22 GB of 192 GB). Idle chats stop after 45 min while memory is plentiful.')).toBeInTheDocument();
    expect(screen.queryByText('Stop idle chats after')).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Stop Fix the build' }));
    await waitFor(() => expect(stopped).toBe('s1'));
  });

  it('an empty process list does not say no chat is running', async () => {
    const client = createFakeHost({
      'processes.list': () => ({
        processes: [],
        terminals: { count: 0, rssBytes: 0 },
        totalRssBytes: 0, idleStopMinutes: 45, maxLive: 48,
        budget: { automatic: true, pressure: 'normal', totalBytes: 0, availableBytes: 0, perChatBytes: 0, maxBytes: 0 },
      }),
    });
    renderWithIdx(<RunningNow />, { client });
    expect(await screen.findByText(CHAT_PROCESSES.none)).toBeInTheDocument();
    expect(screen.queryByText('No chat is running')).toBeNull();
  });
});
