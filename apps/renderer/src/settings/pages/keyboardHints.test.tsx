import { act, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../../test/fakeHost';
import { renderWithIdx } from '../../test/render';
import { openFolds } from '../../test/openFolds';
import { usePrefs } from '../../theme/prefs';
import { Keyboard } from './keyboard';
import { Section } from '../row';
import { NumberRow, TextRow } from '../row/rows';

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const row = (k: string): HTMLElement => document.querySelector(`[data-setting-key="${k}"]`) as HTMLElement;

describe('Hint style follows Show shortcut hints', () => {
  beforeEach(() => { usePrefs.setState({ showShortcutHints: false }); });
  it('cannot be picked while hints are off', async () => {
    renderWithIdx(<Keyboard />, { client: createFakeHost({ 'settings.get': () => ({}) } as never) });
    await settle();
    await openFolds(); // IDX-1680: Hint style is in Advanced
    const tabs = within(row('shortcutHintMode')).getAllByRole('radio');
    expect(tabs.length).toBeGreaterThan(1);
    for (const t of tabs) expect(t).toHaveAttribute('aria-disabled', 'true');
  });
  it('can be picked once hints are on', async () => {
    usePrefs.setState({ showShortcutHints: true });
    renderWithIdx(<Keyboard />, { client: createFakeHost({ 'settings.get': () => ({}) } as never) });
    await settle();
    await openFolds();
    for (const t of within(row('shortcutHintMode')).getAllByRole('radio')) expect(t).not.toHaveAttribute('aria-disabled');
  });
});

describe('short fields share one trailing unit slot', () => {
  it('a dollar field and a minutes field end in the same fixed-width slot', async () => {
    renderWithIdx(
      <Section name="Test"><TextRow short prefix="$" k="spendAlerts.dayUsd" /><NumberRow k="stuckJobMinutes" unit="min" /></Section>,
      { client: createFakeHost({ 'settings.get': () => ({}) } as never) },
    );
    await settle();
    const slot = (r: HTMLElement) => r.querySelector('span.w-14');
    expect(slot(row('spendAlerts.dayUsd'))).not.toBeNull();
    expect(slot(row('stuckJobMinutes'))?.textContent).toBe('min');
    expect(row('spendAlerts.dayUsd').querySelector('[aria-hidden]')?.textContent).toBe('$');
    expect(row('spendAlerts.dayUsd').querySelector('input')?.className).toContain('pl-6');
  });
});
