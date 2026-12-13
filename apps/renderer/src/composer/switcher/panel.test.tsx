import { MODEL_SWITCHER } from '#config';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ModelInfo } from '../../host/rpc';
import { createFakeHost } from '../../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../../test/fixtures';
import { openModelTray } from '../../test/modelTray';
import { renderWithIdx } from '../../test/render';
import { Composer } from '../Composer';
import { dropAgentPrefix } from './ModelSwitcher';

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

  it('ticket 1379: a menu, not a panel: 440 to 640 px wide, at most 70% of the window tall, one column; agents are group headings with their mark, no row of agent marks', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: draft() });
    const tray = await openModelTray(user);
    const box = tray.querySelector('[data-model-tray]') as HTMLElement;
    const w = Number(box.getAttribute('data-menu-width'));
    expect(w).toBeGreaterThanOrEqual(MODEL_SWITCHER.menuMinPx);
    expect(w).toBeLessThanOrEqual(MODEL_SWITCHER.menuMaxPx);
    // IDX-1657: one column always; the effort choice is one line under the list, so the box is the menu width.
    expect(box.getAttribute('style')).toContain(`${w}px`);
    expect([MODEL_SWITCHER.menuMinPx, MODEL_SWITCHER.menuMaxPx, MODEL_SWITCHER.menuMaxHeightPx, MODEL_SWITCHER.menuMaxVh]).toEqual([440, 640, 440, 70]);
    expect(box.getAttribute('style')).toContain(`${MODEL_SWITCHER.menuMaxVh}vh`); // ticket 1388: the whole menu has the fixed height; the list scrolls inside it
    // One column: no account rail; the agents are a row of marks under the search.
    expect(within(tray).queryByRole('navigation')).toBeNull();
    expect(tray.querySelector('[data-switch-agent]')).toBeNull();
    expect(within(tray).queryByRole('group', { name: MODEL_SWITCHER.copy.scopeLabel })).toBeNull();
    const heads = Array.from(tray.querySelectorAll('[role="group"][aria-label]')).map((g) => g.getAttribute('aria-label'));
    expect(heads).toEqual(['Claude']); // ticket 1707: one harness per model list; the Harness picker switches harness
    for (const g of Array.from(tray.querySelectorAll('[role="group"][aria-label]'))) expect(g.querySelector('svg, [data-cli-mark]')).not.toBeNull();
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

  it('IDX-1657: the effort choice is one line under the list, beside the name of the highlighted model; a model with none shows no empty pane', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: draft() });
    const tray = await openModelTray(user);
    const under = tray.querySelector('[data-switch-options]') as HTMLElement;
    expect(under.tagName).toBe('DIV');
    expect(tray.querySelector('aside')).toBeNull();
    expect(under.compareDocumentPosition(tray.querySelector('[data-model-scroll]') as HTMLElement) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy(); // the list comes first
    const effort = within(under).getByRole('radiogroup', { name: MODEL_SWITCHER.copy.effort });
    expect(within(effort).getAllByRole('radio').map((b) => b.textContent)).toEqual(['Low', 'Medium', 'High', 'Extra high', 'Max']);
    expect(within(effort).getByRole('radio', { name: 'Medium' })).toHaveAttribute('aria-checked', 'true');
    expect(under.querySelector('[data-effort-model]')!.textContent).toBe('Fam A 5.5');
    await user.hover(within(tray).getByRole('option', { name: /Fam H 5\.5/ }));
    expect(tray.querySelector('[data-switch-options]')).toBeNull(); // this one takes no effort: nothing is drawn
    expect(tray.querySelector('[data-effort-panel]')).toBeNull();
  });

  for (const [win, chipTop, minListRows] of [[900, 830, 12], [480, 440, 0]] as const) {
    it(`the list follows the room: a ${win} px window (composer box at ${chipTop - 60}) gives a tall list, never under the floor, never over ${MODEL_SWITCHER.menuMaxVh}% of the window`, async () => {
      const was = window.innerHeight;
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: win });
      const formTop = chipTop - 60;
      const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const chip = this.getAttribute?.('data-picker') === 'model';
        if (this.tagName === 'FORM') return { x: 0, y: formTop, top: formTop, bottom: formTop + 120, left: 0, right: 400, width: 400, height: 120, toJSON: () => ({}) } as DOMRect; // the composer box: the menu opens above it
        return { x: 0, y: chip ? chipTop : 0, top: chip ? chipTop : 0, bottom: chip ? chipTop + 28 : 0, left: 0, right: 100, width: chip ? 100 : 0, height: chip ? 28 : 0, toJSON: () => ({}) } as DOMRect;
      });
      try {
        const { user } = renderWithIdx(<Composer />, { client: host(), state: started() });
        const tray = await openModelTray(user);
        const box = tray.querySelector('[data-model-tray]') as HTMLElement;
        const asked = Number(box.getAttribute('data-menu-height'));
        const shown = Math.min(asked, win * MODEL_SWITCHER.menuMaxVh / 100); // what the box's style (min(px, vh)) really gives
        const floor = MODEL_SWITCHER.menuChromePx + MODEL_SWITCHER.menuEffortPx + 96;
        expect(asked).toBe(Math.max(floor, formTop - 8)); // the room above the composer box
        expect(box.getAttribute('style')).toContain(`${MODEL_SWITCHER.menuMaxVh}vh`);
        expect(shown).toBeGreaterThanOrEqual(Math.min(floor, win * 0.7));
        const listPx = shown - MODEL_SWITCHER.menuChromePx - MODEL_SWITCHER.menuEffortPx;
        expect(Math.floor(listPx / 32)).toBeGreaterThanOrEqual(minListRows); // rows are 32 px
        expect(tray.querySelector('[data-model-scroll]')!.className).toMatch(/overflow-y-auto/); // only the list scrolls
      } finally { rect.mockRestore(); Object.defineProperty(window, 'innerHeight', { configurable: true, value: was }); }
    });
  }

  it('ticket 1388: picking another model keeps the menu open and moves the tick; a click on the model in use closes', async () => {
    const client = host();
    const { user } = renderWithIdx(<Composer />, { client, state: draft() });
    const tray = await openModelTray(user);
    await user.click(within(tray).getByRole('option', { name: /Fam H 5\.5/ }));
    expect(screen.queryByRole('dialog', { name: MODEL_SWITCHER.copy.label })).not.toBeNull(); // still open
    await vi.waitFor(() => expect(within(tray).getByRole('option', { name: /Fam H 5\.5/ }).querySelector(`[aria-label="${MODEL_SWITCHER.copy.current}"]`)).not.toBeNull());
    expect(within(tray).queryByRole('radiogroup', { name: MODEL_SWITCHER.copy.effort })).toBeNull();
    await user.click(within(tray).getByRole('option', { name: /Fam H 5\.5/ }));
    expect(screen.queryByRole('dialog', { name: MODEL_SWITCHER.copy.label })).toBeNull();
  });

  it('ticket 1388: the menu keeps one width and one height across picks; the list scrolls inside', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: started() });
    const tray = await openModelTray(user);
    const box = tray.querySelector('[data-model-tray]') as HTMLElement;
    const size = () => [box.getAttribute('data-menu-width'), box.getAttribute('data-menu-height'), box.getAttribute('style')];
    const before = size();
    await user.click(within(tray).getByRole('option', { name: /Fam H 5\.5/ }));
    expect(size()).toEqual(before);
    const scroller = box.querySelector('[data-model-scroll]') as HTMLElement;
    expect(scroller.className).toMatch(/\bpb-3\b/); // the last row clears the bottom edge
    expect(scroller.className).toMatch(/\bflex-1\b/);
  });

  it('ticket 1388: the agent\'s own name is not repeated on its rows under its heading', () => {
    expect(dropAgentPrefix('OpenCode/Beam Free', 'OpenCode')).toBe('Beam Free');
    expect(dropAgentPrefix('opencode / Beam Free', 'OpenCode')).toBe('Beam Free');
    expect(dropAgentPrefix('Other/Beam Free', 'OpenCode')).toBe('Other/Beam Free');
    expect(dropAgentPrefix('OpenCode', 'OpenCode')).toBe('OpenCode');
  });

  it('keyboard: focus lands in search, arrows move, Enter picks, Esc closes', async () => {
    const client = host();
    const { user } = renderWithIdx(<Composer />, { client, state: started() });
    const tray = await openModelTray(user);
    const box = within(tray).getByRole('combobox', { name: MODEL_SWITCHER.copy.searchLabel });
    expect(box).toHaveFocus();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(client.calls.at(-1)).toMatchObject({ method: 'session.setModel' });
    expect(screen.queryByRole('dialog', { name: MODEL_SWITCHER.copy.label })).not.toBeNull(); // ticket 1388: a pick stays open for the effort
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: MODEL_SWITCHER.copy.label })).toBeNull();
  });
});
