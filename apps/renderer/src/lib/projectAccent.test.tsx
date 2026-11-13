import { render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { PROJECT_ACCENT } from '#config';
import { PlaceIcon } from '../shell/PlaceIcon';
import { placeMenu } from '../shell/placeMenu';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { DEFAULT_ICON_COLOR, chosenSlot, projectAccent, setProjectAccent, useProjectAccent } from './projectAccent';
import * as accent from './projectAccent';

describe('one calm folder colour (ticket 424)', () => {
  beforeEach(() => { localStorage.clear(); usePrefs.setState({ accentByProject: {} }); });
  it('every project without a pick shows the same shared colour token, whatever its id', () => {
    for (const id of ['a', 'b', 'c', 'rebel-lekhak', 'yt-metrics', '3f2a-91c0']) expect(projectAccent(id)).toBe(DEFAULT_ICON_COLOR);
    expect(DEFAULT_ICON_COLOR).toBe('var(--idx-project-icon)');
  });
  it('the icon carries the shared colour, no slot and no "Project colour" hover text', () => {
    const { container } = render(<><PlaceIcon project={{ id: 'p1', kind: 'folder' } as never} /><PlaceIcon project={{ id: 'p2', kind: 'folder' } as never} /></>);
    const svgs = [...container.querySelectorAll('svg')];
    expect(svgs).toHaveLength(2);
    for (const s of svgs) {
      expect(s.getAttribute('style')).toContain('--idx-project-icon');
      expect(s.hasAttribute('data-project-colour')).toBe(false);
      expect(s.hasAttribute('data-project-icon')).toBe(true);
    }
    expect(container.querySelector('[title]')).toBeNull();
  });
  it('nothing assigns colours automatically any more (the ticket 414 spreading is retired)', () => {
    expect(Object.keys(accent)).not.toContain('planAccents');
    expect(Object.keys(accent)).not.toContain('useAssignProjectAccents');
    expect(Object.keys(accent)).not.toContain('accentSlot');
  });
  it('old saved automatic assignments are ignored; saved picks keep working', () => {
    const p = sanitizePrefs({ accentByProject: { a: 2 }, accentAssigned: { b: 5 }, accentSpread: true });
    expect(p.accentByProject).toEqual({ a: 2 });
    usePrefs.setState({ accentByProject: p.accentByProject });
    expect(projectAccent('a')).toBe('var(--idx-project-2)');
    expect(projectAccent('b')).toBe(DEFAULT_ICON_COLOR);
  });
});

describe('optional project colour, the person\'s choice only (ticket 379, ticket 424)', () => {
  beforeEach(() => { localStorage.clear(); usePrefs.setState({ accentByProject: {} }); });
  it('a chosen slot shows; Default goes back to the shared colour', () => {
    const id = 'proj-1';
    expect(chosenSlot(usePrefs.getState().accentByProject[id])).toBeNull();
    setProjectAccent(id, 3);
    expect(usePrefs.getState().accentByProject[id]).toBe(3);
    expect(projectAccent(id)).toBe('var(--idx-project-3)');
    setProjectAccent(id, null);
    expect(usePrefs.getState().accentByProject[id]).toBeUndefined();
    expect(projectAccent(id)).toBe(DEFAULT_ICON_COLOR);
  });
  it('drops out-of-range stored slots', () => {
    const p = sanitizePrefs({ accentByProject: { a: 2, b: 0, c: 99, d: 'x', e: 7 } });
    expect(p.accentByProject).toEqual({ a: 2, e: 7 });
  });
  it('the hook follows the choice and a coloured icon says Project colour, never a status', async () => {
    setProjectAccent('p9', 5);
    const { result } = renderHook(() => useProjectAccent('p9'));
    expect(result.current).toMatchObject({ slot: 5, name: 'Blue', chosen: true });
    const { container } = render(<PlaceIcon project={{ id: 'p9', kind: 'folder' } as never} />);
    expect(container.querySelector('[title]')).toBeNull();
    const svg = container.querySelector('svg');
    expect(svg).toBeTruthy();
    await userEvent.hover(svg!);
    const tip = await screen.findByRole('tooltip', { name: /^Project colour: Blue/ });
    expect(tip).toHaveTextContent(/not a status/);
    expect(svg?.getAttribute('style')).toContain('--idx-project-5');
    expect(svg?.getAttribute('data-project-colour')).toBe('5');
  });
  it('the place menu offers Default and every colour; Default is checked until a colour is picked', () => {
    const p = { id: 'p9', name: 'x', path: '/x', kind: 'folder' } as never;
    const sub = () => {
      const entry = placeMenu(p, { archivedCount: () => 0 } as never, { rename() {}, openIn: () => [] })
        .flatMap((e) => (e.kind === 'item' && e.submenu ? e.submenu : [e])).find((e) => e.id === 'colour'); // ticket 639: under Project settings ▸
      return entry && entry.kind === 'item' ? { entry, sub: entry.submenu ?? [] } : null;
    };
    let m = sub()!;
    expect(m.sub.filter((e) => e.kind === 'item')).toHaveLength(1 + PROJECT_ACCENT.count);
    expect(m.sub.find((e) => e.id === 'colour-auto' && e.kind === 'item' && e.checked && e.label === PROJECT_ACCENT.copy.none)).toBeTruthy();
    expect(m.entry.kind === 'item' && m.entry.tooltip).toBe(PROJECT_ACCENT.copy.none); // ticket 639: one line per row
    setProjectAccent('p9', 2);
    m = sub()!;
    expect(m.sub.find((e) => e.id === 'colour-2' && e.kind === 'item' && e.checked)).toBeTruthy();
    expect(m.sub.find((e) => e.id === 'colour-auto' && e.kind === 'item' && e.checked)).toBeFalsy();
  });
});
