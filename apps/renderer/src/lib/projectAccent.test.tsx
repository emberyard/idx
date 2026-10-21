import { render, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { PROJECT_ACCENT } from '#config';
import { PlaceIcon } from '../shell/PlaceIcon';
import { placeMenu } from '../shell/placeMenu';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { accentSlot, effectiveSlot, projectAccent, setProjectAccent, useProjectAccent } from './projectAccent';

describe('projectAccent', () => {
  it('is deterministic and within the seven calm slots', () => {
    expect(accentSlot('abc')).toBe(accentSlot('abc'));
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', '3f2a-91c0']) {
      const n = accentSlot(id);
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(7);
      expect(projectAccent(id)).toBe(`var(--idx-project-${n})`);
    }
  });
  it('spreads projects over the slots', () => {
    const used = new Set(Array.from({ length: 60 }, (_, i) => accentSlot(`project-${i}`)));
    expect(used.size).toBeGreaterThanOrEqual(6);
  });
});

describe('project colour choice (IDX-379)', () => {
  beforeEach(() => { localStorage.clear(); usePrefs.setState({ accentByProject: {} }); });
  it('a chosen slot wins over the id hash, Automatic goes back to it', () => {
    const id = 'proj-1';
    const auto = accentSlot(id);
    const other = auto === 3 ? 4 : 3;
    expect(effectiveSlot(id, undefined)).toBe(auto);
    setProjectAccent(id, other);
    expect(usePrefs.getState().accentByProject[id]).toBe(other);
    expect(effectiveSlot(id, usePrefs.getState().accentByProject[id])).toBe(other);
    setProjectAccent(id, null);
    expect(usePrefs.getState().accentByProject[id]).toBeUndefined();
  });
  it('drops out-of-range stored slots', () => {
    const p = sanitizePrefs({ accentByProject: { a: 2, b: 0, c: 99, d: 'x', e: 7 } });
    expect(p.accentByProject).toEqual({ a: 2, e: 7 });
  });
  it('the hook follows the choice and the icon says Project colour, never a status', () => {
    setProjectAccent('p9', 5);
    const { result } = renderHook(() => useProjectAccent('p9'));
    expect(result.current).toMatchObject({ slot: 5, name: 'Teal', chosen: true });
    const { container } = render(<PlaceIcon project={{ id: 'p9', kind: 'folder' } as never} />);
    expect(container.querySelector('[title]')?.getAttribute('title')).toMatch(/^Project colour: Teal\. .*not a status/);
    expect(container.querySelector('svg')?.getAttribute('style')).toContain('--idx-project-5');
  });
  it('the place menu offers Automatic and every colour, checked on the current one', () => {
    setProjectAccent('p9', 2);
    const entry = placeMenu({ id: 'p9', name: 'x', path: '/x', kind: 'folder' } as never, { archivedCount: () => 0 } as never, { rename() {}, openIn: () => [] }).find((e) => e.id === 'colour');
    const sub = entry && entry.kind === 'item' ? entry.submenu ?? [] : [];
    expect(sub.filter((e) => e.kind === 'item')).toHaveLength(1 + PROJECT_ACCENT.count);
    expect(sub.find((e) => e.id === 'colour-2' && e.kind === 'item' && e.checked)).toBeTruthy();
    expect(sub.find((e) => e.id === 'colour-auto' && e.kind === 'item' && e.checked)).toBeFalsy();
  });
});
