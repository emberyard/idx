import { describe, expect, it, vi } from 'vitest';
import { CHAT_PROCESSES } from '#config';
import { useToasts } from '../ui/Toast';
import { budgetSentence } from '../settings/RunningNow';
import { showLowMemoryNotice } from './lowMemoryNotice';

const GB = 1024 ** 3;

describe('low memory (ticket 1446, bug-bash #21)', () => {
  it('one warning toast names how many agents run and links to Running now, only in the focused window', () => {
    useToasts.setState({ items: [] });
    const open = vi.fn();
    const focus = vi.spyOn(document, 'hasFocus');
    focus.mockReturnValue(false);
    showLowMemoryNotice({ agents: 3 }, open);
    expect(useToasts.getState().items).toHaveLength(0);
    focus.mockReturnValue(true);
    showLowMemoryNotice({ agents: 3 }, open);
    const [t] = useToasts.getState().items;
    expect(t).toMatchObject({ title: 'This Mac is low on memory: 3 agents running', description: CHAT_PROCESSES.lowMemory.body, tone: 'warning' });
    t!.action!.onClick();
    expect(open).toHaveBeenCalled();
    focus.mockRestore();
  });

  it('Running now says how many Claude terminals share the limit', () => {
    const base = { processes: [], terminals: { count: 2, rssBytes: 0 }, totalRssBytes: 0, idleStopMinutes: 5, maxLive: 1 };
    const budget = { automatic: true, pressure: 'critical' as const, totalBytes: 8 * GB, availableBytes: GB, perChatBytes: 0.5 * GB, maxBytes: 0.5 * GB };
    expect(budgetSentence({ ...base, budget: { ...budget, agentTerminals: 2 } })).toContain('Up to 1 chat can stay live on this Mac (using about 512 MB of 8 GB). 2 Claude terminals count toward it.');
    expect(budgetSentence({ ...base, budget })).not.toContain('Claude terminal');
  });
});
