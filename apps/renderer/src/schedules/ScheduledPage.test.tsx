import { SCHEDULES } from '@idx/protocol/config-schedules';
import type { ScheduleDraft, ScheduleItem, ScheduleRun, SchedulesSnapshot } from '@idx/protocol/schemas';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ScheduledPage } from './ScheduledPage';

const C = SCHEDULES.copy;
const project = makeProject({ id: '11111111-1111-4111-8111-111111111111', name: 'Site', kind: 'repo', archived: false });
const profile = makeProfile({ id: 'personal', label: 'Personal', provider: 'claude' });

function item(over: Partial<ScheduleItem> = {}): ScheduleItem {
  return {
    id: 'sched-1', projectId: project.id, prompt: 'Say pong', kind: 'claude', profileId: 'personal',
    permissionMode: 'ask', allowWithoutAsking: false, cadence: { kind: 'daily', hour: 9, minute: 0 },
    where: 'new', sessionId: null, skipIfRunning: true, stopAfterMinutes: null, pauseNearLimit: true,
    catchUp: true, shape: 'one', tryCount: null, workerCount: null, paused: false, pauseReason: null,
    pausedBy: null, nextAt: 1_763_700_000_000, createdAt: 1, updatedAt: 1, needsYou: false, ...over,
  };
}

function snap(items: ScheduleItem[] = [], runs: ScheduleRun[] = [], flags: Partial<Pick<SchedulesSnapshot, 'tryN' | 'lead'>> = {}): SchedulesSnapshot {
  return { items, runs, tryN: false, lead: false, ...flags };
}

const state = { projects: { [project.id]: project }, profiles: [profile] };

describe('Scheduled page', () => {
  it('says there is nothing yet', async () => {
    const client = createFakeHost({ 'schedules.list': () => snap() });
    renderWithIdx(<ScheduledPage />, { client, state });
    expect(await screen.findByText(C.empty)).toBeInTheDocument();
    expect(screen.getByText(C.emptyHint)).toBeInTheDocument();
    // ticket 1806: one kit empty state with the one action; the header button only shows once the list has rows.
    expect(screen.getByTestId('scheduled-empty')).toHaveAttribute('data-kit', 'empty-state');
    expect(screen.getAllByRole('button', { name: C.new })).toHaveLength(1);
    expect(screen.getByTestId('scheduled-header')).toHaveAttribute('data-kit', 'page-header');
  });

  it('shows the New schedule button in the page header once there are rows', async () => {
    const client = createFakeHost({ 'schedules.list': () => snap([item()]) });
    renderWithIdx(<ScheduledPage />, { client, state });
    const header = await screen.findByTestId('scheduled-header');
    expect(within(header).getByRole('button', { name: C.new })).toBeInTheDocument();
    expect(screen.queryByTestId('scheduled-empty')).toBeNull();
  });

  it('saves a prompt and shows the row', async () => {
    const saved = item();
    const client = createFakeHost({
      'schedules.list': () => snap(),
      'schedules.save': (p: ScheduleDraft) => item({ prompt: p.prompt, permissionMode: p.permissionMode }),
    });
    const { user } = renderWithIdx(<ScheduledPage />, { client, state });
    await user.click(await screen.findByRole('button', { name: C.new }));
    await user.type(screen.getByTestId('schedule-prompt'), 'Say pong');
    await user.click(screen.getByTestId('schedule-save'));
    const call = client.calls.find((c) => c.method === 'schedules.save');
    expect(call?.params).toMatchObject({
      prompt: 'Say pong', projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'accept-edits', where: 'new', shape: 'one',
    });
    expect(await screen.findByTestId(`schedule-row-${saved.id}`)).toBeInTheDocument();
  });

  it('refuses Run without asking until the person confirms it', async () => {
    const client = createFakeHost({
      'schedules.list': () => snap(),
      'schedules.save': (p: ScheduleDraft) => item({ permissionMode: p.permissionMode, allowWithoutAsking: p.allowWithoutAsking === true }),
    });
    const { user } = renderWithIdx(<ScheduledPage />, { client, state });
    await user.click(await screen.findByRole('button', { name: C.new }));
    await user.type(screen.getByTestId('schedule-prompt'), 'Say pong');
    await user.click(screen.getByRole('combobox', { name: (n) => n.startsWith(C.mode) }));
    await user.click(await screen.findByRole('option', { name: 'Run without asking' }));
    expect(screen.getByText(C.warningBody)).toBeInTheDocument();
    expect(screen.getByTestId('scheduled-page').textContent?.toLowerCase()).not.toContain('bypass');
    expect(screen.getByTestId('schedule-save')).toBeDisabled();
    await user.click(screen.getByTestId('schedule-without-asking'));
    expect(screen.getByTestId('schedule-save')).toBeEnabled();
    await user.click(screen.getByTestId('schedule-save'));
    const call = client.calls.filter((c) => c.method === 'schedules.save').at(-1);
    expect(call?.params).toMatchObject({ permissionMode: 'bypass', allowWithoutAsking: true });
  });

  it('shows a failed run as needs you and opens the chat', async () => {
    const run: ScheduleRun = {
      id: 'run-1', scheduleId: 'sched-1', startedAt: Date.parse('2026-11-21T09:00:00'), finishedAt: Date.parse('2026-11-21T09:01:00'),
      state: 'failed', reason: C.chatFailed, sessionIds: ['chat-1'],
    };
    const client = createFakeHost({ 'schedules.list': () => snap([item({ needsYou: true })], [run]) });
    const { user, store } = renderWithIdx(<ScheduledPage />, { client, state });
    const row = await screen.findByTestId('schedule-row-sched-1');
    await user.click(within(row).getByRole('button'));
    expect(screen.getByText(C.states.failed)).toBeInTheDocument();
    expect(screen.getAllByText(C.needsYou).length).toBeGreaterThan(0);
    await user.click(screen.getByTestId('schedule-open-chat'));
    expect(store.getState().view).toBe('chat');
    expect(store.getState().activeSessionByProject[project.id]).toBe('chat-1');
  });
});
