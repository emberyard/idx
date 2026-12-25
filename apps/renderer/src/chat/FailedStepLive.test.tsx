import { render, screen } from '@testing-library/react';
import { renderWithIdx } from '../test/render';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { TimelineItem, ToolCall } from './timeline';
import { ToolStep } from './ToolStep';
import { WorkRow } from './WorkRow';

type Work = Extract<TimelineItem, { kind: 'work' }>;
const call = (o: Partial<ToolCall>): ToolCall => ({ id: 't', name: 'Bash', input: { command: 'pnpm test' }, output: null, isError: false, ...o });
const work = (o: Partial<Work>): Work => ({ kind: 'work', id: 'w', durationMs: 94_000, startedAt: 0, entries: [], live: false, ...o });
const tool = (c: Partial<ToolCall>) => ({ kind: 'tool' as const, call: call(c) });

describe('a failed step opens itself, live (IDX-283)', () => {
  it('a step that mounts running and then fails opens by itself', () => {
    const { container, rerender } = render(<ToolStep call={call({})} live now={0} />);
    expect(screen.getByRole('button', { name: /Ran|Running/ })).toHaveAttribute('aria-expanded', 'false');
    rerender(<ToolStep call={call({ output: 'Exit code 1\nboom', isError: true })} live now={0} />);
    expect(screen.getByRole('button', { name: /Ran|Running/ })).toHaveAttribute('aria-expanded', 'true');
    expect(container.querySelector('[data-output][data-error]')).toHaveTextContent('boom');
  });
  it('a click by the user wins over the default, before and after the failure', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ToolStep call={call({})} live now={0} />);
    await user.click(screen.getByRole('button', { name: /Ran|Running/ }));
    await user.click(screen.getByRole('button', { name: /Ran|Running/ }));
    rerender(<ToolStep call={call({ output: 'Exit code 1\nboom', isError: true })} live now={0} />);
    expect(screen.getByRole('button', { name: /Ran|Running/ })).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('an open failed step shows its error once (IDX-1499)', () => {
  it('a long script: the error is in the last lines of what it printed, on screen once', () => {
    const script = 'set -e\ncd ~/Movies/shoot\nls -la\nfor f in *.mov; do\n  echo "== $f"\n  ffprobe -v error "$f"\ndone';
    const out = ['Exit code 1', ...Array.from({ length: 12 }, (_, i) => (i === 8 ? 'ffprobe: clip_8.mov: Invalid data found when processing input' : `codec_name=h264 clip_${i}.mov`))].join('\n');
    const { container } = render(<ToolStep call={call({ input: { command: script, description: 'List videos and probe their specs' }, output: out, isError: true })} live now={0} />);
    expect(screen.getByRole('button', { name: /List videos/ })).toHaveAttribute('aria-expanded', 'true');
    // ticket 1899: the row says it failed; the reason is in the printed lines, not repeated in a line of its own.
    expect(container.querySelector('[data-part="last-lines"] [data-output][data-error]')).toHaveTextContent('Invalid data found');
    expect(container.querySelector('[data-failure-reason]')).toBeNull();
  });
  it('a short failure is in the well itself, so there is no second reason line', () => {
    const { container } = render(<ToolStep call={call({ output: 'Exit code 1\nboom: file not found', isError: true })} live now={0} />);
    expect(container.querySelector('[data-output][data-error]')).toHaveTextContent('boom: file not found');
    expect(container.querySelector('[data-failure-reason]')).toBeNull();
  });
});

describe('the Worked row says how many failed (IDX-283)', () => {
  it('names the failure count on the closed row', () => {
    renderWithIdx(<WorkRow item={work({ entries: [tool({ output: 'ok' }), tool({ id: 'b', output: 'Exit code 1\nx', isError: true })] })} now={0} />);
    const row = screen.getByRole('button', { name: /^Ran 2 commands/ });
    expect(row).toHaveTextContent('Ran 2 commands · 1 failed · 1m 34s');
    expect(row).toHaveAttribute('aria-expanded', 'false');
  });
  it('says nothing when nothing failed, and a never-ran call (tool_use_error) is not a failure', () => {
    renderWithIdx(<WorkRow item={work({ entries: [tool({ output: 'ok' }), tool({ id: 'b', output: '<tool_use_error>nope</tool_use_error>', isError: true })] })} now={0} />);
    expect(document.querySelector<HTMLElement>('[data-work-head] button')!).not.toHaveTextContent('failed');
  });
  it('counts failures while the turn is still working', () => {
    renderWithIdx(<WorkRow item={work({ live: true, durationMs: null, entries: [tool({ isError: true, output: 'Exit code 2\nx' })] })} now={5000} />);
    expect(screen.getByRole('button', { name: /steps?/ })).toHaveTextContent('1 failed');
  });
});
