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

  it('saves a threshold and a rule switch, and Reset puts the default back', async () => {
    const h = createFakeHost({ 'supervisor.list': () => ({ enabled: true, watching: 0, checkedAt: 1, chats: [] }), 'settings.get': () => ({ ...SET, supervisorLimits: { stuck: 30 } }), 'settings.set': () => SET });
    const { user } = renderWithIdx(<SupervisorCard />, { client: h });
    const input = await screen.findByRole('textbox', { name: /Stuck: minutes/ });
    await waitFor(() => { expect((input as HTMLInputElement).value).toBe('30'); });
    await user.clear(input);
    await user.type(input, '15{Enter}');
    await waitFor(() => { expect(h.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ supervisorLimits: { stuck: 15 } }); });
    await user.click(screen.getByRole('switch', { name: /Loop: Same call again and again/ }));
    await waitFor(() => { expect(h.calls.filter((c) => c.method === 'settings.set').at(-1)?.params).toEqual({ supervisorOff: ['loop'] }); });
  });

  it('rejects a number outside the rule\'s range', async () => {
    const { user } = renderWithIdx(<SupervisorCard />, { client: createFakeHost({ 'supervisor.list': () => ({ enabled: true, watching: 0, checkedAt: 1, chats: [] }), 'settings.get': () => SET, 'settings.set': () => SET }) });
    const input = await screen.findByRole('textbox', { name: /Failing: failed steps in a row/ });
    await user.type(input, '99{Enter}');
    expect(await screen.findByText(SUPERVISOR.copy.invalid(2, 20))).toBeInTheDocument();
  });

  it('IDX-1165: supervisorOff and supervisorLimits are one wrapper each, with one item per rule; defaults 10 / 3 / 4; Reset writes the empty value', async () => {
    const h = createFakeHost({ 'supervisor.list': () => ({ enabled: true, watching: 0, checkedAt: 1, chats: [] }), 'settings.get': () => ({ ...SET, supervisorOff: ['loop'], supervisorLimits: { stuck: 30 } }), 'settings.set': () => SET });
    const { user } = renderWithIdx(<SupervisorCard />, { client: h });
    await screen.findByText(SUPERVISOR.copy.empty);
    expect(document.querySelectorAll('[data-setting-key="supervisorOff"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-setting-key="supervisorLimits"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-setting-key="supervisorOff"] [data-setting-item]')).toHaveLength(SUPERVISOR.ids.length);
    expect(document.querySelectorAll('[data-setting-key="supervisorLimits"] [data-setting-item]')).toHaveLength(3);
    expect(SUPERVISOR.ids.filter((id) => SUPERVISOR.rules[id].limits.max > 0).map((id) => SUPERVISOR.rules[id].defaultValue).sort((a, b) => a - b)).toEqual([3, 4, 10]);
    expect(screen.getByRole('textbox', { name: /Stuck: minutes/ })).toHaveAttribute('placeholder', '10');
    await waitFor(() => { expect(screen.getByRole('switch', { name: /Loop: Same call again and again/ })).not.toBeChecked(); });
    const off = document.querySelector('[data-setting-key="supervisorOff"]') as HTMLElement;
    await user.hover(off);
    await user.click(within(off).getByTestId('setting-reset'));
    await waitFor(() => { expect(h.calls.filter((c) => c.method === 'settings.set').at(-1)?.params).toEqual({ supervisorOff: [] }); });
    const lim = document.querySelector('[data-setting-key="supervisorLimits"]') as HTMLElement;
    await user.click(within(lim).getByTestId('setting-reset'));
    await waitFor(() => { expect(h.calls.filter((c) => c.method === 'settings.set').at(-1)?.params).toEqual({ supervisorLimits: {} }); });
  });
});
