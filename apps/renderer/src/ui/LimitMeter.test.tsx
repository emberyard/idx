import { limitBar, limitBarOf, limitView, limitWindowName } from '@idx/protocol/limit-view';
import { windowInfo } from '../accounts/meta';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { windowBar } from '../activity/limitsModel';
import { stripAccounts } from '../usage/stripModel';
import { makeProfile } from '../test/fixtures';
import { LimitMeter, LimitRow } from './Meter';

// The one plan-limit bar (fill = what is LEFT; ink, amber when low, red when nothing is left; one state word; no bar when not reported).
describe('one limit bar', () => {
  it('the same account gives the same fill and state in Details (the limit view) and Activity (the account windows)', () => {
    const now = Date.now();
    const usage = { accountId: 'dub', updatedAt: now, windows: [{ id: 'seven_day', percent: 91, resetsAt: now + 7_200_000, at: now }, { id: 'five_hour', percent: 16, resetsAt: now + 3_600_000, at: now }] };
    const details = limitBarOf(limitView(usage as never, now).tightest!);
    const strip = stripAccounts([makeProfile({ id: 'dub', label: 'Dubmate', provider: 'claude', kind: 'claude-subscription' })], { dub: usage } as never, {}, now)[0]!;
    const activity = windowBar(strip.windows.find((w) => w.id === 'seven_day')!);
    expect(details).toMatchObject({ left: 9, state: 'near', figure: '9% left', word: 'Running low' });
    expect({ left: activity.left, state: activity.state, figure: activity.figure, word: activity.word }).toEqual({ left: details.left, state: details.state, figure: details.figure, word: details.word });
  });

  it('9% left: a 9%-wide amber fill, the amber figure and ONE word', () => {
    const { container } = render(<LimitRow name="This week" bar={limitBar({ percent: 91 })} meta="Resets Today 03:30" />);
    expect((container.querySelector('[data-limit-fill]') as HTMLElement).style.width).toBe('9%');
    expect(container.querySelector('[data-limit-fill]')!.className).toContain('bg-attn');
    expect(container.querySelector('[data-limit-figure]')!.className).toContain('text-attn-text');
    expect(container.textContent).toBe('This week9% leftRunning low · Resets Today 03:30');
  });

  it('a refused window: red "Limit reached", an empty track with a red outline and start mark, and no "Near" or "Running low"', () => {
    const { container } = render(<LimitRow name="This week" bar={limitBar({ percent: 100, reached: true })} meta="Resets Sun 15:29" />);
    const meter = screen.getByRole('meter');
    expect(meter).toHaveAttribute('data-state', 'reached');
    expect(meter.className).toContain('ring-danger');
    expect(container.querySelector('[data-limit-end]')).not.toBeNull();
    expect((container.querySelector('[data-limit-fill]') as HTMLElement).style.width).toBe('0%');
    expect(container.querySelector('[data-limit-figure]')).toHaveTextContent('Limit reached');
    expect(container.querySelector('[data-limit-figure]')!.className).toContain('text-danger-text');
    expect(container.textContent).not.toMatch(/Near|Running low/);
    expect(container.textContent!.match(/Limit reached/g)).toHaveLength(1);
  });

  it('Not reported: the words, never a bar (an empty bar would read as 0)', () => {
    const { container } = render(<LimitRow name="This week" bar={limitBar({})} />);
    expect(screen.queryByRole('meter')).toBeNull();
    expect(container.textContent).toBe('This weekNot reported');
    const alone = render(<LimitMeter bar={limitBar({})} label="x" />);
    expect(alone.container.firstChild).toBeNull();
  });

  it('the pace mark sits where the fill would end at an even pace, only when asked for', () => {
    const bar = limitBar({ percent: 91, evenPace: 70 });
    const { container, rerender } = render(<LimitMeter bar={bar} label="x" />);
    expect(container.querySelector('[data-pace]')).toBeNull();
    rerender(<LimitMeter bar={bar} label="x" showPace paceTestId="p" />);
    expect(screen.getByTestId('p')).toHaveAttribute('data-pace', '30');
    expect((screen.getByTestId('p') as HTMLElement).style.left).toBe('30%');
  });

  it('one window name on every surface: Activity, the panel and Settings (windowInfo) say what Details (the limit view) says', () => {
    const now = Date.now();
    const ids = ['five_hour', 'seven_day', 'weekly', 'monthly', 'seven_day_model_fable', 'seven_day_opus', 'seven_day_sonnet', 'claude_and_gpt_models_weekly', 'gemini_models_5h', 'plan_weekly', 'cursor_models_weekly', 'other_models_weekly'];
    for (const id of ids) expect([id, windowInfo(id, now + 3_600_000).label]).toEqual([id, limitWindowName(id, now + 3_600_000)]);
    // The owner's case: the Fable window in Activity (account windows) and in Details (the limit view).
    const usage = { accountId: 'dub', updatedAt: now, windows: [{ id: 'seven_day_model_fable', percent: 18, resetsAt: now + 7_200_000, at: now }] };
    const strip = stripAccounts([makeProfile({ id: 'dub', label: 'Dubmate', provider: 'claude', kind: 'claude-subscription' })], { dub: usage } as never, {}, now)[0]!;
    expect(strip.windows[0]!.label).toBe('Fable this week');
    expect(limitView(usage as never, now).windows[0]!.name).toBe('Fable this week');
  });
});
