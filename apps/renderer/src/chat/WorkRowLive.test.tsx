import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import type { TimelineItem } from './timeline';
import { WorkRow } from './WorkRow';

type Work = Extract<TimelineItem, { kind: 'work' }>;
const work = (o: Partial<Work>): Work => ({ kind: 'work', id: 'w', durationMs: null, startedAt: 0, entries: [], live: true, ...o });
const bash = (command: string) => ({ kind: 'tool' as const, call: { id: 't', name: 'Bash', input: { command }, output: null, isError: false } });

// ticket 361: the live status line names the running step. ticket 755: the row names the steps, and the header holds the clock.
describe('Working row does not repeat the live status line', () => {
  it('while the turn runs: "Working · 2 steps", no duration and no step text', () => {
    renderWithIdx(<WorkRow item={work({ entries: [bash('ls'), bash('pnpm test --filter host')] })} now={65_000} />);
    expect(screen.getByRole('button', { name: /Working · 2 steps/ })).toBeInTheDocument();
    expect(screen.getByRole('button').textContent).not.toMatch(/\d+s/);
    expect(screen.queryByTestId('live-step')).toBeNull();
    expect(screen.getByRole('button').textContent).not.toContain('pnpm test');
  });
  it('IDX-1189: an open live run lays its steps over the answer, so closing them does not push the column', async () => {
    const user = userEvent.setup();
    renderWithIdx(<WorkRow item={work({ id: 'live-open', entries: [bash('ls')] })} now={1000} />);
    await user.click(screen.getByRole('button', { name: /Working/ }));
    const steps = document.querySelector('[data-steps]') as HTMLElement;
    expect(steps).not.toBeNull();
    expect(steps.className).toMatch(/absolute/);
    expect(steps.className).toMatch(/overflow-y-auto/);
    expect(steps.className).toMatch(/max-h-40/);
  });
  it('a finished turn shows no live step', () => {
    renderWithIdx(<WorkRow item={work({ live: false, durationMs: 4000, entries: [bash('ls')] })} now={0} />);
    expect(screen.queryByTestId('live-step')).toBeNull();
  });
});

// ticket 926: in a chat that stopped with an error, a run with a failed step starts open (the failure sits next to the error card).
describe('failed run in an errored chat', () => {
  it('starts open; the same run in a healthy chat stays folded', async () => {
    const { renderWithIdx } = await import('../test/render');
    const { makeSession } = await import('../test/fixtures');
    const failed = { kind: 'tool' as const, call: { id: 'f', name: 'Bash', input: { command: 'pnpm test' }, output: 'FAIL x', isError: true } };
    const item = work({ id: 'w-err', live: false, durationMs: 1000, entries: [failed] });
    const one = renderWithIdx(<WorkRow item={item} now={0} sessionId="s1" />, { state: { sessions: { s1: makeSession({ id: 's1', status: 'error' }) } } });
    expect(screen.getByRole('button', { name: /Worked/ })).toHaveAttribute('aria-expanded', 'true');
    one.unmount();
    renderWithIdx(<WorkRow item={{ ...item, id: 'w-ok' }} now={0} sessionId="s1" />, { state: { sessions: { s1: makeSession({ id: 's1', status: 'idle' }) } } });
    expect(screen.getByRole('button', { name: /Worked/ })).toHaveAttribute('aria-expanded', 'false');
  });
});
