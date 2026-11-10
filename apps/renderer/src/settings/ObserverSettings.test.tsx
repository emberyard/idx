import { OBSERVER } from '#config';
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { pendingResets, DEFAULT_RESET_VALUES } from './resetModel';
import { ObserverSettings } from './ObserverSettings';

/** ticket 514: Settings ▸ General ▸ Watch alerts: each rule On/Off, each threshold with its default and Reset, and the section Reset. */
beforeEach(() => { localStorage.clear(); usePrefs.setState({ ...DEFAULT_PREFS }); });

describe('Watch alerts settings (ticket 514)', () => {
  it('lists every rule on by default except Waiting (ticket 617: off until turned on); the switch turns one off and back on', async () => {
    const { user } = renderWithIdx(<ObserverSettings />);
    for (const id of OBSERVER.ids) {
      const box = within(screen.getByText(`${OBSERVER.rules[id].word}: ${OBSERVER.rules[id].label}`).closest('[data-observer-setting]') as HTMLElement).getByRole('switch');
      if (id === 'waiting') expect(box).not.toBeChecked(); else expect(box).toBeChecked();
    }
    await user.click(screen.getByRole('switch', { name: /Waiting: / }));
    expect(usePrefs.getState().observerOn).toEqual(['waiting']);
    expect(usePrefs.getState().observerOff).toEqual([]);
    await user.click(screen.getByRole('switch', { name: /Waiting: / }));
    expect(usePrefs.getState().observerOn).toEqual([]);
    await user.click(screen.getByRole('switch', { name: /Stuck: / }));
    expect(usePrefs.getState().observerOff).toEqual(['stuck']);
    await user.click(screen.getByRole('switch', { name: /Stuck: / }));
    expect(usePrefs.getState().observerOff).toEqual([]);
  });

  it('a threshold shows its default as the placeholder, rejects a bad value, stores a good one, and Reset puts the default back', async () => {
    const { user } = renderWithIdx(<ObserverSettings />);
    const box = screen.getByRole('textbox', { name: /Stuck: minutes/ });
    expect(box).toHaveAttribute('placeholder', String(OBSERVER.rules.stuck.defaultValue));
    await user.type(box, '0');
    await user.tab();
    expect(await screen.findByRole('alert')).toHaveTextContent(OBSERVER.copy.invalid(1, 240));
    expect(usePrefs.getState().observerLimits).toEqual({});
    await user.clear(box);
    await user.type(box, '25');
    await user.tab();
    expect(usePrefs.getState().observerLimits).toEqual({ stuck: 25 });
    await user.click(within(box.closest('div')!.parentElement!).getByRole('button', { name: OBSERVER.copy.reset }));
    expect(usePrefs.getState().observerLimits).toEqual({});
  });

  it('the section Reset lists the change and the default restores both keys; snoozes and expectations are never touched', () => {
    const current = { ...DEFAULT_RESET_VALUES, observerOff: ['loop'], observerOn: ['waiting'], observerLimits: { waiting: 90 }, observerSnooze: { a: 5 } };
    const changes = pendingResets('notifications', current).filter((c) => c.label === OBSERVER.copy.settingsTitle);
    expect(changes).toHaveLength(1);
    expect(changes[0]!.from).toContain('Failing Off');
    expect(changes[0]!.from).toContain('Waiting On (90 minutes)');
    expect(changes[0]!.to).toContain('Stuck On (10 minutes)');
    expect(changes[0]!.to).toContain('Waiting Off');
    expect(changes[0]!.keys).toEqual(['observerOff', 'observerOn', 'observerLimits']);
    expect(pendingResets('notifications', { ...DEFAULT_RESET_VALUES, observerSnooze: { a: 5 }, observerExpect: { a: { at: 1, minutes: 5, baseUsd: null } } }).some((c) => c.label === OBSERVER.copy.settingsTitle)).toBe(false);
  });
});
