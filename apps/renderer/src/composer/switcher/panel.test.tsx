import { MODEL_SWITCHER } from '#config';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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

  it('is 760 to 1100 px wide (IDX-1370: grows with the window) with a 232 px column of agents, each with its mark, name and limit', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: draft() });
    const tray = await openModelTray(user);
    // IDX-1370: grows with the window between 760 and 1100 px, never past its edges.
    expect(MODEL_SWITCHER.popoverMaxUnits * 4).toBe(1100);
    expect((tray.querySelector('[data-model-tray]') as HTMLElement).getAttribute('style')).toContain(`${MODEL_SWITCHER.popoverVw}vw`);
    expect(MODEL_SWITCHER.popoverUnits * 4).toBe(760);
    expect(MODEL_SWITCHER.agentsUnits * 4).toBe(232);
    const agents = within(tray).getByRole('navigation', { name: MODEL_SWITCHER.copy.agents });
    expect(Array.from(agents.querySelectorAll('[data-switch-account]')).map((b) => b.getAttribute('data-switch-account'))).toEqual(['personal', 'gem']);
    expect(agents.querySelectorAll('svg').length).toBeGreaterThanOrEqual(2);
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
