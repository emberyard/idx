import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import type { TimelineItem } from './timeline';
import { STEP_GRID } from './stepGrid';
import { WorkRow } from './WorkRow';

type Work = Extract<TimelineItem, { kind: 'work' }>;
const work = (o: Partial<Work>): Work => ({ kind: 'work', id: 'w', durationMs: null, startedAt: 0, entries: [], live: true, ...o });
const bash = (command: string) => ({ kind: 'tool' as const, call: { id: 't', name: 'Bash', input: { command }, output: null, isError: false } });

// ticket 361: the live status line names the running step. ticket 755: the row names the steps, and the header holds the clock.
describe('Working row does not repeat the live status line', () => {
  it('while the turn runs the folded line names no step: the one running line at the foot of the thread does', () => {
    renderWithIdx(<WorkRow item={work({ entries: [{ ...bash('ls'), call: { ...bash('ls').call, id: 'a', output: 'x' } }, bash('pnpm test --filter host')] })} now={65_000} />);
    const head = screen.getByRole('button');
    expect(document.querySelectorAll('[data-live-step]')).toHaveLength(0);
    expect(head.textContent).toMatch(/2 steps$/);
    expect(head.textContent).not.toMatch(/Working|Running|pnpm/);
    expect(head.textContent).not.toMatch(/\d+s/);
  });
  it('an open live run stays in the transcript, with no inner scroll', async () => {
    const user = userEvent.setup();
    renderWithIdx(<WorkRow item={work({ id: 'live-open', entries: [bash('ls')] })} now={1000} />);
    await user.click(screen.getByRole('button', { name: /steps?/ }));
    const steps = document.querySelector('[data-steps]') as HTMLElement;
    expect(steps).not.toBeNull();
    expect(steps.className).not.toMatch(/absolute/);
    expect(steps.className).not.toMatch(/overflow-y-auto/);
    expect(steps.className).not.toMatch(/max-h-40/);
  });
  it('a long live run collapses older steps into one row and keeps the newest', async () => {
    const user = userEvent.setup();
    const entries = Array.from({ length: 8 }, (_, i) => bash(`echo step ${i + 1}`));
    renderWithIdx(<WorkRow item={work({ id: 'live-long', entries })} now={1000} />);
    await user.click(screen.getByRole('button', { name: /steps?/ }));
    const earlier = screen.getByRole('button', { name: 'Show 2 earlier steps' });
    expect(document.querySelector('[data-steps]')?.textContent).toContain('echo step 8');
    expect(document.querySelector('[data-steps]')?.textContent).not.toContain('echo step 1');
    await user.click(earlier);
    expect(document.querySelector('[data-steps]')?.textContent).toContain('echo step 1');
  });
  it('an open step list sits behind one guide line; every row has the same icon column and label gap, 4 px apart', async () => {
    const user = userEvent.setup();
    const entries = [...Array.from({ length: 8 }, (_, i) => bash(`echo step ${i + 1}`)), { kind: 'thinking' as const, text: 'a note' }];
    renderWithIdx(<WorkRow item={work({ id: 'live-align', entries })} now={1000} />);
    await user.click(screen.getByRole('button', { name: /steps?/ }));
    const list = document.querySelector('[data-steps]') as HTMLElement;
    for (const c of STEP_GRID.indent.split(' ')) expect(list.classList.contains(c)).toBe(true);
    const rows = [...list.querySelectorAll(':scope > [data-tool-step] > div > button, :scope > [data-fold] button, :scope > [data-earlier-steps]')];
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const r of rows) for (const c of STEP_GRID.row.split(' ')) expect(r.classList.contains(c)).toBe(true);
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
    expect(document.querySelector<HTMLElement>('[data-work-head] button')!).toHaveAttribute('aria-expanded', 'true');
    one.unmount();
    renderWithIdx(<WorkRow item={{ ...item, id: 'w-ok' }} now={0} sessionId="s1" />, { state: { sessions: { s1: makeSession({ id: 's1', status: 'idle' }) } } });
    expect(document.querySelector<HTMLElement>('[data-work-head] button')!).toHaveAttribute('aria-expanded', 'false');
  });
});

// IDX-1486 (live:display width section): the kit Button is shrink-0, so a long work line pushed "Open changes" out of a narrow chat.
describe('work row in a narrow chat', () => {
  it('the work line may shrink (and cut its words) beside Open changes', () => {
    renderWithIdx(<WorkRow item={work({ id: 'narrow', live: false, durationMs: 4000, entries: [{ ...bash('ls'), call: { ...bash('ls').call, output: 'x' } }] })} now={9000} />);
    const line = document.querySelector('[data-work-head] button') as HTMLElement;
    expect(line.className.split(/\s+/)).toContain('shrink');
    expect(line.className.split(/\s+/)).not.toContain('shrink-0');
  });

  it('ticket 1656: thoughts listed beside the steps are counted apart, so the header never says 3 steps over six rows', () => {
    const entries: Work['entries'] = [
      { kind: 'thinking', text: 'a' }, { ...bash('ls'), call: { ...bash('ls').call, id: 'a', output: 'x' } },
      { kind: 'thinking', text: 'b' }, { ...bash('pwd'), call: { ...bash('pwd').call, id: 'b', output: 'x' } },
      { kind: 'thinking', text: 'c' }, bash('sleep 9'),
    ];
    renderWithIdx(<WorkRow item={work({ entries })} now={1000} />);
    expect(screen.getByRole('button').textContent).toMatch(/3 steps · 3 thoughts$/);
  });
});
