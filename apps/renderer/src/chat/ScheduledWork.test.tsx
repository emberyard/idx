import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LABS, SCHEDULED_WORK } from '#config';
import type { LabRow, LabsSnapshot } from '@idx/protocol/schemas';
import { makeMessage, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { ScheduledWork } from './ScheduledWork';

const seedLab = (state: 'on' | 'off'): void => {
  const f = LABS.features.find((x) => x.id === SCHEDULED_WORK.labId)!;
  const row = { id: f.id, name: f.name, what: f.what, writes: f.writes, since: f.since, ships: f.ships, limited: f.limited, state, projects: [], cap: null } as LabRow;
  useLabsStore.setState({ snapshot: { features: [row] } as unknown as LabsSnapshot, load: 'ready' });
};
afterEach(() => useLabsStore.setState({ snapshot: null, load: 'loading' }));

const now = Date.now();
const messages = [
  makeMessage({ id: 'a1', role: 'assistant', ts: now - 1000, parts: [{ type: 'tool_use', id: 't1', name: 'CronCreate', input: { cron: '*/10 * * * *', prompt: 'check the build' } }] }),
  makeMessage({ id: 'r1', role: 'tool', ts: now - 900, parts: [{ type: 'tool_result', id: 't1', output: 'Scheduled job id job42', isError: false }] }),
];
const state = (live: boolean) => ({ sessions: { s1: makeSession({ id: 's1' }) }, messages: { s1: messages }, live: live ? { s1: true as const } : {} });

describe('IDX-235 scheduled work list', () => {
  it('lists the job and Cancel sends the CLI\'s own cancel as a message', async () => {
    seedLab('on');
    const { user, client } = renderWithIdx(<ScheduledWork sessionId="s1" />, { state: state(true) });
    expect(screen.getByText('check the build')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: SCHEDULED_WORK.copy.cancel }));
    expect(client.calls.filter((c) => c.method === 'session.send').map((c) => c.params)).toEqual([{ sessionId: 's1', text: SCHEDULED_WORK.copy.cancelMessage('job42'), attachments: [] }]);
  });
  it('is hidden with the Labs switch Off and for a stopped CLI (its jobs died with it)', () => {
    seedLab('off');
    const a = renderWithIdx(<ScheduledWork sessionId="s1" />, { state: state(true) });
    expect(a.container.querySelector('[data-testid="scheduled-work"]')).toBeNull();
    seedLab('on');
    const b = renderWithIdx(<ScheduledWork sessionId="s1" />, { state: state(false) });
    expect(b.container.querySelector('[data-testid="scheduled-work"]')).toBeNull();
  });
});
