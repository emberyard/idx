import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { TimelineItem } from './timeline';
import { WorkRow } from './WorkRow';

type Work = Extract<TimelineItem, { kind: 'work' }>;
const work = (o: Partial<Work>): Work => ({ kind: 'work', id: 'w', durationMs: null, startedAt: 0, entries: [], live: true, ...o });
const bash = (command: string) => ({ kind: 'tool' as const, call: { id: 't', name: 'Bash', input: { command }, output: null, isError: false } });

// ticket 361: the live status line names the running step. ticket 755: the row names the steps, and the header holds the clock.
describe('Working row does not repeat the live status line', () => {
  it('while the turn runs: "Working · 2 steps", no duration and no step text', () => {
    render(<WorkRow item={work({ entries: [bash('ls'), bash('pnpm test --filter host')] })} now={65_000} />);
    expect(screen.getByRole('button', { name: /Working · 2 steps/ })).toBeInTheDocument();
    expect(screen.getByRole('button').textContent).not.toMatch(/\d+s/);
    expect(screen.queryByTestId('live-step')).toBeNull();
    expect(screen.getByRole('button').textContent).not.toContain('pnpm test');
  });
  it('a finished turn shows no live step', () => {
    render(<WorkRow item={work({ live: false, durationMs: 4000, entries: [bash('ls')] })} now={0} />);
    expect(screen.queryByTestId('live-step')).toBeNull();
  });
});
