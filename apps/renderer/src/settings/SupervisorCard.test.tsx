import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SUPERVISOR } from '@idx/protocol/config-supervisor';
import type { SupervisorList } from '@idx/protocol/supervisor';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { SupervisorCard } from './SupervisorCard';

const SET = { sandboxCleanupDays: 0 };
const flagged: SupervisorList = {
  enabled: true, watching: 2, checkedAt: 1,
  chats: [{
    sessionId: 's1', projectName: 'Alpha', chatName: 'Fix the build',
    flags: [{ rule: 'loop', sessionId: 's1', since: 1, text: 'Claude called Read 4 times with the same input.' }, { rule: 'budget', sessionId: 's1', since: 1, text: 'This chat has cost about $6.00; the chat budget is $5.00.' }],
    stats: { lastProgressAt: 1, failedInRow: 0, repeatCalls: 4, repeatTool: 'Read', costUsd: 6, burnUsdPerHour: 12, budgetUsd: 5, agentMs: 120_000, waitMs: 60_000 },
  }],
};

describe('Diagnostics ▸ Supervisor (ticket 506)', () => {
  it('lists each flagged chat with why, the spend rate and the waiting split', async () => {
    renderWithIdx(<SupervisorCard />, { client: createFakeHost({ 'supervisor.list': () => flagged, 'settings.get': () => SET }) });
    const row = await screen.findByText(/Alpha · Fix the build/);
    expect(row).toBeInTheDocument();
    const chat = document.querySelector('[data-supervisor-chat="s1"]') as HTMLElement;
    expect(within(chat).getByText(/Claude called Read 4 times/)).toBeInTheDocument();
    expect(chat.querySelector('[data-supervisor-flag="budget"]')).not.toBeNull();
    expect(chat.querySelector('[data-supervisor-facts]')?.textContent).toMatch(/Spend rate: .*per hour/);
    expect(chat.querySelector('[data-supervisor-facts]')?.textContent).toContain(SUPERVISOR.copy.waitingOnYou);
    expect(screen.getByText(SUPERVISOR.copy.watching(2))).toBeInTheDocument();
  });

  it('says so when nothing is flagged, and when the switch is Off', async () => {
    const { unmount } = renderWithIdx(<SupervisorCard />, { client: createFakeHost({ 'supervisor.list': () => ({ enabled: true, watching: 0, checkedAt: 1, chats: [] }), 'settings.get': () => SET }) });
    expect(await screen.findByText(SUPERVISOR.copy.empty)).toBeInTheDocument();
    unmount();
    renderWithIdx(<SupervisorCard />, { client: createFakeHost({ 'supervisor.list': () => ({ enabled: false, watching: 0, checkedAt: 1, chats: [] }), 'settings.get': () => SET }) });
    expect(await screen.findByText(SUPERVISOR.copy.off)).toBeInTheDocument();
  });
});
