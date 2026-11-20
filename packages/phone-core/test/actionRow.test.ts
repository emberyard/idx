import { describe, expect, it } from 'vitest';
import { labelMinPt, planActions, type ActionItem } from '../src/actionRow';

const failing: ActionItem[] = [
  { id: 'review', label: 'Review' },
  { id: 'rerun', label: 'Re-run failed checks' },
  { id: 'send', label: 'Send failure to agent', primary: true },
];

describe('action rows', () => {
  it('at 375 pt the failing actions stay whole, primary on its own line', () => {
    const plan = planActions(failing, 375);
    expect(plan.menu).toEqual([]);
    expect(plan.rows[0]).toEqual(['send']);
    for (const row of plan.rows) {
      const width = row.reduce((sum, id) => sum + labelMinPt(failing.find((a) => a.id === id)!.label), 0) + 12 * (row.length - 1);
      expect(width).toBeLessThanOrEqual(375);
    }
    expect(plan.rows.flat()).toEqual(expect.arrayContaining(['review', 'rerun', 'send']));
  });

  it('on a 311 pt card the two secondaries share the second line, wrapping inside the button', () => {
    const plan = planActions(failing, 311);
    expect(plan.menu).toEqual([]);
    expect(plan.rows).toEqual([['send'], ['review', 'rerun']]);
    const slot = (311 - 12) / 2;
    expect(labelMinPt('Re-run failed checks')).toBeLessThanOrEqual(slot * 2);
  });

  it('a label that cannot wrap onto two lines moves into the menu', () => {
    const plan = planActions([...failing, { id: 'long', label: 'x'.repeat(80) }], 311);
    expect(plan.menu).toEqual(['long']);
    expect(plan.rows.flat()).not.toContain('long');
  });
});
