import { MODEL_SWITCHER } from '#config';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ModelInfo } from '../../host/rpc';
import { createFakeHost } from '../../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../../test/fixtures';
import { openModelTray } from '../../test/modelTray';
import { renderWithIdx } from '../../test/render';
import { Composer } from '../Composer';

/** design v5: the model picker is ONE floating panel anchored to the model chip. It is never part of the page flow. */
const m = (value: string, displayName: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({ value, displayName, description: `${displayName} line`, ...extra } as ModelInfo);
const CLAUDE = [
  m('opus', 'Fam A 5.5', { supportsEffort: true, effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] as never }),
  m('haiku', 'Fam H 5.5'),
];
const profiles = [makeProfile({ id: 'personal', label: 'Personal' }), makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' })];
const host = () => createFakeHost({ 'account.models': (p: { id: string }) => ({ models: p.id === 'gem' ? [m('gemini-2.5-pro', 'Gemini 2.5 Pro')] : CLAUDE, source: 'cli' }), 'session.models': () => CLAUDE } as never);
const draft = (model = 'opus') => ({ activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) }, profiles, activeSessionByProject: { p1: null }, draft: { model, mode: 'ask' as const, profileId: 'personal', chatOptions: { effort: 'medium' } } }) as never;
const started = (model = 'opus') => ({ ...(draft(model) as object), activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model, profileId: 'personal' }) } }) as never;

describe('the model panel floats', () => {
  for (const [name, state] of [['a new chat', draft()], ['a chat', started()]] as const) {
    it(`${name}: opening it adds nothing to the composer's flow and moves nothing (the composer's top is unchanged)`, async () => {
      const { user } = renderWithIdx(<Composer />, { client: host(), state });
      const form = screen.getByRole('form', { name: 'Composer' });
      const before = { top: form.getBoundingClientRect().top, children: form.childElementCount, html: form.innerHTML };
      await screen.findByRole('button', { name: 'Model: Fam A 5.5' });
      const tray = await openModelTray(user);
      expect(form.contains(tray)).toBe(false); // it is a layer over the page, anchored to the chip
      expect(tray.closest('[data-kit="popover"]')).not.toBeNull();
      expect(tray.closest('[data-kit="popover"]')!.className).toContain('fixed');
      expect(form.getBoundingClientRect().top).toBe(before.top);
      expect(form.childElementCount).toBe(before.children);
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog', { name: MODEL_SWITCHER.copy.label })).toBeNull();
      expect(form.getBoundingClientRect().top).toBe(before.top);
      expect(form.childElementCount).toBe(before.children);
    });
  }

  it('ticket 1379: a menu, not a panel: 440 to 640 px wide, at most 440 px tall and half the window, one column with agent chips', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: draft() });
    const tray = await openModelTray(user);
    const box = tray.querySelector('[data-model-tray]') as HTMLElement;
    const w = Number(box.getAttribute('data-menu-width'));
    expect(w).toBeGreaterThanOrEqual(MODEL_SWITCHER.menuMinPx);
    expect(w).toBeLessThanOrEqual(MODEL_SWITCHER.menuMaxPx);
    expect(box.getAttribute('style')).toContain(`${w}px`);
    expect([MODEL_SWITCHER.menuMinPx, MODEL_SWITCHER.menuMaxPx, MODEL_SWITCHER.menuMaxHeightPx, MODEL_SWITCHER.menuMaxVh]).toEqual([440, 640, 440, 50]);
    const scroller = box.querySelector('.overflow-y-auto') as HTMLElement;
    expect(scroller.getAttribute('style')).toContain(`${MODEL_SWITCHER.menuMaxVh}vh`);
    // One column: no account rail; the agents are a row of marks under the search.
    expect(within(tray).queryByRole('navigation')).toBeNull();
    const chips = within(tray).getByRole('group', { name: MODEL_SWITCHER.copy.scopeLabel });
    expect(Array.from(chips.querySelectorAll('[data-switch-agent]')).map((b) => b.getAttribute('aria-label'))).toEqual(['Claude', 'Gemini']);
    expect(chips.querySelectorAll('svg').length).toBeGreaterThanOrEqual(2);
    // The same family as the other menus: radius, border and shadow tokens.
    const pop = tray.closest('[data-kit="popover"]') as HTMLElement;
    for (const cls of ['rounded-lg', 'border-popover-border', 'bg-popover', 'shadow-menu']) expect(pop.className).toContain(cls);
  });

  it('ticket 1379: rows are one line; ⌘1–⌘9 hints show only while ⌘ is held; the model in use has a tick', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: draft() });
    const tray = await openModelTray(user);
    const rows = within(tray).getAllByRole('option');
    expect(rows.every((r) => !r.hasAttribute('data-two-line'))).toBe(true);
    expect(tray.querySelector('kbd, [data-kit="kbd"]')).toBeNull();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.keyDown(window, { key: 'Meta', metaKey: true });
    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(tray.querySelector('kbd, [data-kit="kbd"]')).not.toBeNull();
    fireEvent.keyUp(window, { key: 'Meta' });
    await act(async () => { vi.advanceTimersByTime(10); });
    expect(tray.querySelector('kbd, [data-kit="kbd"]')).toBeNull();
    vi.useRealTimers();
    expect(within(tray).getByRole('option', { name: /^Fam A 5\.5/ }).querySelector(`[aria-label="${MODEL_SWITCHER.copy.current}"]`)).not.toBeNull();
  });

  it('shows the effort row with the levels the highlighted model has, and no row when it has none', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: draft() });
    const tray = await openModelTray(user);
    const effort = within(tray).getByRole('radiogroup', { name: MODEL_SWITCHER.copy.effort });
    expect(within(effort).getAllByRole('radio').map((b) => b.textContent)).toEqual(['Low', 'Medium', 'High', 'Extra high', 'Max']);
    expect(within(effort).getByRole('radio', { name: 'Medium' })).toHaveAttribute('aria-checked', 'true');
    await user.hover(within(tray).getByRole('option', { name: /Fam H 5\.5/ }));
    expect(within(tray).queryByRole('radiogroup', { name: MODEL_SWITCHER.copy.effort })).toBeNull();
  });

  it('keyboard: focus lands in search, arrows move, Enter picks, Esc closes', async () => {
    const client = host();
    const { user } = renderWithIdx(<Composer />, { client, state: started() });
    const tray = await openModelTray(user);
    const box = within(tray).getByRole('combobox', { name: MODEL_SWITCHER.copy.searchLabel });
    expect(box).toHaveFocus();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(client.calls.at(-1)).toMatchObject({ method: 'session.setModel' });
    expect(screen.queryByRole('dialog', { name: MODEL_SWITCHER.copy.label })).toBeNull();
  });
});
