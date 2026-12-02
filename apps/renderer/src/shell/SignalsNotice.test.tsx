import { act, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SIGNALS } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';

const toast = vi.fn();
vi.mock('../ui', async (orig) => ({ ...(await orig<typeof import('../ui')>()), toast: (...a: unknown[]) => toast(...a) }));
vi.mock('../setup/FirstRunSetup', () => ({ useFirstRunPending: () => false }));
const { SignalsNotice } = await import('./SignalsNotice');

const host = (settings: Record<string, unknown>) => {
  const state = { ...settings };
  return createFakeHost({ 'settings.get': () => state as never, 'settings.set': ((p: Record<string, unknown>) => { Object.assign(state, p); return state; }) as never });
};

describe('ticket 1583: the one quiet line about the anonymous usage counts', () => {
  beforeEach(() => { toast.mockClear(); });

  it('shows once as a toast (no dialog), points at the switch, and remembers it', async () => {
    const client = host({});
    renderWithIdx(<SignalsNotice />, { client, state: { boot: { status: 'ready', error: null } } });
    await waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
    const arg = toast.mock.calls[0]![0] as { title: string; description: string; action: { label: string } };
    expect(arg.title).toBe(SIGNALS.copy.noticeTitle);
    expect(arg.description).toBe(SIGNALS.copy.noticeBody);
    expect(arg.description).toMatch(/never your chats, files or names/);
    expect(arg.action.label).toBe(SIGNALS.copy.noticeAction);
    await waitFor(() => expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ usageSignalsNoticeSeen: true }));
  });

  it('an install that already saw it, or turned the counts off, sees nothing', async () => {
    for (const settings of [{ usageSignalsNoticeSeen: true }, { usageSignals: false }]) {
      const client = host(settings);
      renderWithIdx(<SignalsNotice />, { client, state: { boot: { status: 'ready', error: null } } });
      await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    }
    expect(toast).not.toHaveBeenCalled();
  });
});
