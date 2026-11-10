import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { RENDERER, TUNING, resolveTuning } from '#config';
import { renderWithIdx } from '../test/render';
import { tuned, usePrefs } from '../theme/prefs';
import { TuningRows } from './TuningSettings';

beforeEach(() => usePrefs.getState().update({ tuning: {} }));

describe('ticket 517: Fine tuning', () => {
  it('every row has a default inside its own range and a unique id', () => {
    expect(new Set(TUNING.rows.map((r) => r.id)).size).toBe(TUNING.rows.length);
    for (const r of TUNING.rows) { expect(r.default).toBeGreaterThanOrEqual(r.min); expect(r.default).toBeLessThanOrEqual(r.max); }
    expect(TUNING.rows.length).toBeGreaterThanOrEqual(10);
  });
  it('out-of-range, fractional or foreign values read as the default', () => {
    expect(resolveTuning('toastMs', 99_999_999)).toBe(RENDERER.toastDurationMs);
    expect(resolveTuning('toastMs', 1.5)).toBe(RENDERER.toastDurationMs);
    expect(resolveTuning('toastMs', 'x')).toBe(RENDERER.toastDurationMs);
    expect(resolveTuning('toastMs', 9000)).toBe(9000);
  });
  it('a typed value is used by the behaviour and Reset puts the default back', async () => {
    const { user } = renderWithIdx(<TuningRows />);
    expect(tuned('toastMs')).toBe(RENDERER.toastDurationMs);
    const input = screen.getByRole('textbox', { name: /Notice time/ });
    await user.type(input, '9000{Enter}');
    expect(usePrefs.getState().tuning).toEqual({ toastMs: 9000 });
    expect(tuned('toastMs')).toBe(9000);
    await user.click(screen.getByRole('button', { name: /Reset to default: Notice time/ }));
    expect(usePrefs.getState().tuning).toEqual({});
    expect(tuned('toastMs')).toBe(RENDERER.toastDurationMs);
  });
  it('an invalid entry is refused and nothing is stored', async () => {
    const { user } = renderWithIdx(<TuningRows />);
    await user.type(screen.getByRole('textbox', { name: /Notices at once/ }), '99{Enter}');
    expect(screen.getByText(/Enter a whole number from 1 to 8/)).toBeInTheDocument();
    expect(usePrefs.getState().tuning).toEqual({});
  });
});
