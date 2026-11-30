import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { NoticePart } from '@idx/protocol/schemas';
import { renderWithIdx } from '../test/render';
import { DecisionRow } from './DecisionRow';

const AT = new Date(2026, 10, 27, 14, 52).getTime();
const questions = [{ header: 'Relief', question: 'Which relief steps may I take?', multiSelect: true, options: [{ label: 'Quit Chrome', description: 'closes tabs', chosen: true }, { label: 'Stop the build', chosen: false }] }];
const part = (title: string, decision: Partial<NonNullable<NoticePart['decision']>>): NoticePart & { decision: NonNullable<NoticePart['decision']> } => ({
  type: 'notice', kind: 'info', title, tone: 'info',
  decision: { kind: 'question', outcome: 'answered', who: 'mac', at: AT, asked: 'Which relief steps may I take?', questions, ...decision },
});

describe('IDX-1546: the record row', () => {
  it('answered: title, and the fold shows the question, every option, the chosen one marked, who and when in plain words', async () => {
    const { container, user } = renderWithIdx(<DecisionRow part={part('You answered: Quit Chrome', {})} id="d1" sessionId="s1" />);
    expect(screen.getByText('You answered: Quit Chrome')).toBeInTheDocument();
    expect(container.textContent).not.toContain('AskUserQuestion');
    await user.click(screen.getByRole('button', { name: /You answered/ }));
    expect(screen.getByText('Which relief steps may I take?')).toBeInTheDocument();
    const options = [...container.querySelectorAll('[data-decision-option]')];
    expect(options.map((o) => [o.textContent?.replace(/You chose this: /, ''), o.hasAttribute('data-chosen')])).toEqual([['Quit Chrome · closes tabs', true], ['Stop the build', false]]);
    const who = container.querySelector('[data-decision-who]')!.textContent!;
    expect(who).toMatch(/^You, on this Mac · /);
    expect(who).not.toMatch(/\d{4}-\d\d-\d\dT/);
  });

  it('skipped with a note: the offered options and his words are inside, nothing is marked chosen', async () => {
    const p = part('You skipped this question', { outcome: 'skipped', note: 'Just pick the simplest one', questions: [{ ...questions[0]!, options: questions[0]!.options.map((o) => ({ ...o, chosen: false })) }] });
    const { container, user } = renderWithIdx(<DecisionRow part={p} id="d2" sessionId="s1" />);
    await user.click(screen.getByRole('button', { name: /You skipped this question/ }));
    expect(container.querySelectorAll('[data-chosen]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-decision-option]')).toHaveLength(2);
    expect(container.querySelector('[data-decision-note]')!.textContent).toContain('Just pick the simplest one');
  });

  it('closed with no answer and answered from the phone say who', async () => {
    const a = renderWithIdx(<DecisionRow part={part('You skipped this question', { outcome: 'skipped', who: 'none' })} id="d3" sessionId="s1" />);
    await a.user.click(screen.getByRole('button'));
    expect(a.container.querySelector('[data-decision-who]')!.textContent).toMatch(/^Closed with no answer · /);
    a.unmount();
    const b = renderWithIdx(<DecisionRow part={part('You answered: Quit Chrome', { who: 'phone', by: "Rahul's iPhone through Tailscale" })} id="d4" sessionId="s1" />);
    await b.user.click(screen.getByRole('button'));
    expect(b.container.querySelector('[data-decision-who]')!.textContent).toMatch(/^You, on Rahul's iPhone through Tailscale · /);
  });

  it('answered for him while away keeps Change', () => {
    const p = { ...part('IDX chose "Quit Chrome" because you were away', { outcome: 'away', who: 'away' }), awayChoice: { chose: 'Quit Chrome' } };
    const { container } = renderWithIdx(<DecisionRow part={p} id="d5" sessionId="s1" />);
    expect(container.querySelector('[data-away-change]')).not.toBeNull();
  });

  it('a plan shows the plan; an approval shows what was asked to run; Other shows the typed words', async () => {
    const plan = renderWithIdx(<DecisionRow part={part('You kept planning', { kind: 'plan', outcome: 'kept_planning', asked: '1. Add the test', questions: undefined, note: 'smaller steps' })} id="d6" sessionId="s1" />);
    await plan.user.click(screen.getByRole('button'));
    expect(plan.container.querySelector('[data-decision-plan]')!.textContent).toContain('Add the test');
    expect(plan.container.querySelector('[data-decision-note]')!.textContent).toContain('smaller steps');
    plan.unmount();
    const appr = renderWithIdx(<DecisionRow part={part('Denied by you from your Mac: rm -rf build', { kind: 'approval', outcome: 'denied', asked: 'rm -rf build', questions: undefined })} id="d7" sessionId="s1" />);
    await appr.user.click(screen.getByRole('button'));
    expect(appr.container.querySelector('[data-decision-asked]')!.textContent).toContain('rm -rf build');
    appr.unmount();
    const other = renderWithIdx(<DecisionRow part={part('You answered: mine', { questions: [{ ...questions[0]!, other: 'mine' }] })} id="d8" sessionId="s1" />);
    await other.user.click(screen.getByRole('button'));
    expect(other.container.querySelector('[data-decision-other]')!.textContent).toContain('mine');
  });
});

describe('IDX-1546: the focus ring on thread fold rows is for the keyboard only', () => {
  it('the stylesheet hides it in the transcript unless the keyboard moved focus', () => {
    const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8');
    expect(css).toMatch(/html:not\(\[data-focus-kbd\]\) \[data-transcript-scroller\] :is\(button, \[role='button'\]\):focus-visible \{ outline: none; \}/);
  });
});
