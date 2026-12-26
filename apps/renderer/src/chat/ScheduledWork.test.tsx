import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SCHEDULED_WORK } from '#config';
import { makeMessage, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { ScheduledWork } from './ScheduledWork';

afterEach(() => useLabsStore.setState({ snapshot: null, load: 'loading' }));

const now = Date.now();
const messages = [
  makeMessage({ id: 'a1', role: 'assistant', ts: now - 1000, parts: [{ type: 'tool_use', id: 't1', name: 'CronCreate', input: { cron: '*/10 * * * *', prompt: 'check the build' } }] }),
  makeMessage({ id: 'r1', role: 'tool', ts: now - 900, parts: [{ type: 'tool_result', id: 't1', output: 'Scheduled job id job42', isError: false }] }),
];
const state = (live: boolean) => ({ sessions: { s1: makeSession({ id: 's1' }) }, messages: { s1: messages }, live: live ? { s1: true as const } : {} });

describe('IDX-235 scheduled work list', () => {
  it('lists the job and Cancel sends the CLI\'s own cancel as a message', async () => {
    const { user, client } = renderWithIdx(<ScheduledWork sessionId="s1" />, { state: state(true) });
    expect(screen.getByText('check the build')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: SCHEDULED_WORK.copy.cancel }));
    expect(client.calls.filter((c) => c.method === 'session.send').map((c) => c.params)).toEqual([{ sessionId: 's1', text: SCHEDULED_WORK.copy.cancelMessage('job42'), attachments: [] }]);
  });
  it('stays listed when a snapshot says Off, and is hidden for a stopped CLI (its jobs died with it)', () => {
    useLabsStore.setState({ snapshot: { features: [{ id: SCHEDULED_WORK.labId, name: 'Scheduled work', what: 'w', writes: 'w', since: '0.1.60', ships: 'off', limited: { kind: 'projects' }, state: 'off', projects: [], cap: null }] }, load: 'ready' });
    const a = renderWithIdx(<ScheduledWork sessionId="s1" />, { state: state(true) });
    expect(a.container.querySelector('[data-testid="scheduled-work"]')).not.toBeNull();
    const b = renderWithIdx(<ScheduledWork sessionId="s1" />, { state: state(false) });
    expect(b.container.querySelector('[data-testid="scheduled-work"]')).toBeNull();
  });
});

describe('ticket 1480: a watch that stopped says why', () => {
  it('a stopped CLI with a job still due shows the Stopped watching row with the reason, not the live list', () => {
    const { container } = renderWithIdx(<ScheduledWork sessionId="s1" />, { state: state(false) });
    const row = container.querySelector('[data-ended-watch]');
    expect(row?.getAttribute('data-ended-watch')).toBe('cli_gone');
    expect(row?.textContent).toContain(SCHEDULED_WORK.copy.ended.cli_gone);
    expect(container.querySelector('[data-testid="scheduled-work"]')).toBeNull();
  });
  it('a running CLI with its job waiting shows no ended row', () => {
    const { container } = renderWithIdx(<ScheduledWork sessionId="s1" />, { state: state(true) });
    expect(container.querySelector('[data-ended-watch]')).toBeNull();
  });
});

