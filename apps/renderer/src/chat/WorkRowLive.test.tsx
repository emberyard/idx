import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { TimelineItem } from './timeline';
import { WorkRow } from './WorkRow';

type Work = Extract<TimelineItem, { kind: 'work' }>;
const work = (o: Partial<Work>): Work => ({ kind: 'work', id: 'w', durationMs: null, startedAt: 0, entries: [], live: true, ...o });
const bash = (command: string) => ({ kind: 'tool' as const, call: { id: 't', name: 'Bash', input: { command }, output: null, isError: false } });

describe('Working row shows the live step (audit Next)', () => {
  it('while the turn runs: the current tool and its summary next to "Working for…"', () => {
    render(<WorkRow item={work({ entries: [bash('ls'), bash('pnpm test --filter host')] })} now={65_000} />);
    expect(screen.getByRole('button', { name: /Working for 1m 5s/ })).toBeInTheDocument();
    const step = screen.getByTestId('live-step');
    expect(step).toHaveTextContent('Bash');
    expect(step).toHaveTextContent('pnpm test --filter host');
    expect(step).not.toHaveClass('animate-pulse-status');
  });
  it('thinking shows as Thinking; no entries shows no step', () => {
    const { rerender } = render(<WorkRow item={work({ entries: [{ kind: 'thinking', text: 'hmm' }] })} now={1000} />);
    expect(screen.getByTestId('live-step')).toHaveTextContent('Thinking');
    rerender(<WorkRow item={work({ entries: [] })} now={1000} />);
    expect(screen.queryByTestId('live-step')).toBeNull();
  });
  it('a finished turn shows no live step', () => {
    render(<WorkRow item={work({ live: false, durationMs: 4000, entries: [bash('ls')] })} now={0} />);
    expect(screen.queryByTestId('live-step')).toBeNull();
  });
  it('ticket 327: the label never truncates before a long command; the command is what gives way', () => {
    render(<WorkRow item={work({ entries: [bash('cd /tmp && for k in ROS-365 ROS-366 ROS-367 ROS-368; do echo done; done')] })} now={5000} />);
    const label = document.querySelector('[data-work-label]')!;
    expect(label).toHaveClass('shrink-0');
    expect(label).not.toHaveClass('truncate');
    expect(screen.getByTestId('live-step')).toHaveClass('flex-1', 'min-w-0');
    expect(screen.getByTestId('live-step').querySelector('.truncate')).not.toBeNull();
  });
});
