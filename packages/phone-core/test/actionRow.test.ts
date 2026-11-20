import { describe, expect, it } from 'vitest';
import { labelMinPt, planActions, type ActionItem } from '../src/actionRow';

const failing: ActionItem[] = [
  { id: 'review', label: 'Review' },
  { id: 'rerun', label: 'Re-run failed checks' },
  { id: 'send', label: 'Send failure to agent', primary: true },
];

describe('action rows', () => {
  it('at 375 pt the failing actions stay whole, the primary on its own last line', () => {
    const plan = planActions(failing, 375);
    expect(plan.menu).toEqual([]);
    expect(plan.rows.at(-1)).toEqual(['send']);
    for (const row of plan.rows) {
      const width = row.reduce((sum, id) => sum + labelMinPt(failing.find((a) => a.id === id)!.label), 0) + 12 * (row.length - 1);
      expect(width).toBeLessThanOrEqual(375);
    }
    expect(plan.rows.flat()).toEqual(expect.arrayContaining(['review', 'rerun', 'send']));
  });

  it('on a 311 pt card the two secondaries share the second line, wrapping inside the button', () => {
    const plan = planActions(failing, 311);
    expect(plan.menu).toEqual([]);
    expect(plan.rows).toEqual([['review', 'rerun'], ['send']]);
    const slot = (311 - 12) / 2;
    expect(labelMinPt('Re-run failed checks')).toBeLessThanOrEqual(slot * 2);
  });

  it('a label that cannot wrap onto two lines moves into the menu', () => {
    const plan = planActions([...failing, { id: 'long', label: 'x'.repeat(80) }], 311);
    expect(plan.menu).toEqual(['long']);
    expect(plan.rows.flat()).not.toContain('long');
  });

  it('Dynamic Type widens the words: the same labels stop sharing a line, and the planner says so', () => {
    expect(labelMinPt('Re-run failed checks', 1.35)).toBeGreaterThan(labelMinPt('Re-run failed checks'));
    expect(planActions(failing, 311, 1)).toEqual({ rows: [['review', 'rerun'], ['send']], menu: [] });
    const big = planActions(failing, 311, 2.5);
    expect(big.menu).toEqual([]);
    expect(big.rows).toEqual([['review'], ['rerun'], ['send']]);
  });

  it('at an accessibility size a label that cannot wrap in two lines moves into the menu', () => {
    const plan = planActions(failing, 311, 3.5);
    expect(plan.menu).toContain('rerun');
    expect(plan.rows.flat()).not.toContain('rerun');
  });
});
