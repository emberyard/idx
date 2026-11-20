import { OBSERVER, STUCK_JOBS } from '#config';
import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { pendingResets, DEFAULT_RESET_VALUES } from './resetModel';
import { ObserverSettings } from './ObserverSettings';

/** ticket 514: Settings ▸ General ▸ Watch alerts: each rule On/Off, each threshold with its default and Reset, and the section Reset. */
beforeEach(() => { localStorage.clear(); usePrefs.setState({ ...DEFAULT_PREFS }); });

describe('Watch alerts settings (ticket 514)', () => {
  it('lists Stuck and Failing, on by default; the switch turns one off and back on; Over and Waiting have no control', async () => {
    const { user } = renderWithIdx(<ObserverSettings />);
    for (const id of ['stuck', 'loop'] as const) expect(screen.getByRole('switch', { name: OBSERVER.rules[id].settingsLabel ?? OBSERVER.rules[id].label })).toBeChecked();
    expect(screen.queryByRole('switch', { name: /Waiting/ })).toBeNull();
    expect(screen.queryByRole('switch', { name: /Over what you expected/ })).toBeNull();
    await user.click(screen.getByRole('switch', { name: OBSERVER.rules.stuck.settingsLabel ?? OBSERVER.rules.stuck.label }));
    expect(usePrefs.getState().observerOff).toEqual(['stuck']);
    expect(document.querySelector('[data-setting-key="observer.stuck"] [data-changed-dot]')).not.toBeNull();
    await user.click(screen.getByRole('switch', { name: OBSERVER.rules.stuck.settingsLabel ?? OBSERVER.rules.stuck.label }));
    expect(usePrefs.getState().observerOff).toEqual([]);
  });

  it('the row reset turns a rule back on and says so', async () => {
    usePrefs.setState({ observerOff: ['loop'] });
    const { user } = renderWithIdx(<ObserverSettings />);
    await user.click(screen.getByRole('button', { name: new RegExp(`Reset to default: ${OBSERVER.rules.loop.settingsLabel ?? OBSERVER.rules.loop.label}`) }));
    expect(usePrefs.getState().observerOff).toEqual([]);
  });

  it('the silent-job minutes show their default as the placeholder, reject a bad value, store a good one, and the row reset puts the default back', async () => {
    const { user } = renderWithIdx(<ObserverSettings />);
    const box = screen.getByRole('textbox', { name: STUCK_JOBS.copy.settingLabel });
    expect(box).toHaveAttribute('placeholder', String(STUCK_JOBS.capMinutes));
    await user.type(box, '0');
    await user.tab();
    expect(await screen.findByText(/Enter a whole number from 1 to 1440/)).toBeInTheDocument();
    expect(usePrefs.getState().stuckJobMinutes).toBeNull();
    await user.clear(box);
    await user.type(box, '25');
    await user.tab();
    expect(usePrefs.getState().stuckJobMinutes).toBe(25);
    await user.click(screen.getByRole('button', { name: new RegExp(`Reset to default: ${STUCK_JOBS.copy.settingLabel}`) }));
    expect(usePrefs.getState().stuckJobMinutes).toBeNull();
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
