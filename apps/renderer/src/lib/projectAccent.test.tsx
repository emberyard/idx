import { act, render, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { PROJECT_ACCENT, RENDERER } from '#config';
import { PlaceIcon } from '../shell/PlaceIcon';
import { placeMenu } from '../shell/placeMenu';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { createIdxStore } from '../store/store';
import { IdxProvider } from '../store/context';
import type { Project } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { accentSlot, effectiveSlot, planAccents, projectAccent, setProjectAccent, useAssignProjectAccents, useProjectAccent } from './projectAccent';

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
  beforeEach(() => { localStorage.clear(); usePrefs.setState({ accentByProject: {}, accentAssigned: {}, accentSpread: false }); });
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
    expect(result.current).toMatchObject({ slot: 5, name: 'Blue', chosen: true });
    const { container } = render(<PlaceIcon project={{ id: 'p9', kind: 'folder' } as never} />);
    expect(container.querySelector('[title]')?.getAttribute('title')).toMatch(/^Project colour: Blue\. .*not a status/);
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

const counts = (m: Record<string, number>, ids: string[]) => { const c = new Map<number, number>(); for (const id of ids) c.set(m[id]!, (c.get(m[id]!) ?? 0) + 1); return c; };

describe('least-used assignment (IDX-414)', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `p-${i}-${(i * 7919) % 97}`);
  it('five projects get five different colours, however their ids hash', () => {
    for (const set of [ids(5), ['rebel-lekhak', 'yt-metrics', 'universal-tool', 'llm-rating-on-videos', 'rahul-fitness'], ['a', 'a1', 'a2', 'a3', 'a4']]) {
      const m = planAccents(set, {}, {}, true);
      expect(new Set(set.map((id) => m[id])).size).toBe(5);
    }
  });
  it('no slot is shared by more than ceil(n/7) projects, for any n', () => {
    for (const n of [1, 6, 7, 8, 14, 15, 30]) {
      const set = ids(n);
      const m = planAccents(set, {}, {}, true);
      expect(Math.max(...counts(m, set).values()), `n=${n}`).toBeLessThanOrEqual(Math.ceil(n / PROJECT_ACCENT.count));
    }
  });
  it('is the same whatever order the projects arrive in', () => {
    const set = ids(9);
    expect(planAccents([...set].reverse(), {}, {}, true)).toEqual(planAccents(set, {}, {}, true));
  });
  it('a person\'s pick is never touched and counts as a use of its slot', () => {
    const set = ids(7);
    const m = planAccents(set, { [set[0]!]: 3 }, {}, true);
    expect(m[set[0]!]).toBeUndefined();
    const others = set.slice(1).map((id) => m[id]);
    expect(others.filter((x) => x === 3)).toHaveLength(0);
    expect(new Set(others).size).toBe(6);
  });
  it('a given slot is kept for good: later projects fill the free slots, nobody moves', () => {
    const first = ids(4);
    const a = planAccents(first, {}, {}, true);
    const later = [...first, 'zz-new-1', 'zz-new-2', 'aa-new-3'];
    const b = planAccents(later, {}, a, false);
    for (const id of first) expect(b[id]).toBe(a[id]);
    expect(new Set(later.map((id) => b[id])).size).toBe(7);
  });
  it('archived projects do not count: leaving the list frees their slot, and they keep it for when they come back', () => {
    const set = ids(7);
    const a = planAccents(set, {}, {}, true);
    const gone = set[0]!;
    const rest = set.slice(1);
    const b = planAccents([...rest, 'new-one'], {}, a, false);
    expect(b[gone]).toBe(a[gone]);
    expect(b['new-one']).toBe(a[gone]);
  });
  it('the one-time spread redeals old, colliding assignments but leaves a pick alone', () => {
    const set = ids(5);
    const collided = Object.fromEntries(set.map((id) => [id, 1]));
    const m = planAccents(set, { [set[0]!]: 1 }, collided, true);
    expect(new Set(set.slice(1).map((id) => m[id])).size).toBe(4);
    expect(set.slice(1).every((id) => m[id] !== 1)).toBe(true);
  });
});

describe('useAssignProjectAccents (IDX-414)', () => {
  beforeEach(() => { localStorage.clear(); usePrefs.setState({ accentByProject: {}, accentAssigned: {}, accentSpread: false }); });
  const project = (id: string, extra: Partial<Project> = {}): Project => ({ id, name: id, path: `/${id}`, kind: 'folder', createdAt: 1, lastOpenedAt: 1, pinned: false, archived: false, ...extra });
  const mount = (projects: Project[]) => {
    const store = createIdxStore('w1', { boot: { status: 'ready' } as never, projects: Object.fromEntries(projects.map((p) => [p.id, p])) });
    const wrapper = ({ children }: { children: React.ReactNode }) => <IdxProvider store={store} client={createFakeHost()}>{children}</IdxProvider>;
    renderHook(() => useAssignProjectAccents(), { wrapper });
    return store;
  };
  it('assigns distinct colours to the open projects, ignores archived ones, and shows them on the icons', () => {
    mount([project('a'), project('b'), project('c'), project('d'), project('e'), project('old', { archived: true })]);
    const { accentAssigned, accentSpread } = usePrefs.getState();
    expect(accentSpread).toBe(true);
    expect(Object.keys(accentAssigned).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(new Set(Object.values(accentAssigned)).size).toBe(5);
    const { result } = renderHook(() => useProjectAccent('c'));
    expect(result.current).toMatchObject({ slot: accentAssigned['c'], chosen: false });
  });
  it('survives a restart: the saved assignment is read back and nothing moves, even with new projects', () => {
    const store = mount([project('a'), project('b'), project('c')]);
    const before = { ...usePrefs.getState().accentAssigned };
    act(() => { usePrefs.setState(sanitizePrefs(JSON.parse(localStorage.getItem(RENDERER.storage.prefs) ?? '{}'))); });
    expect(usePrefs.getState().accentAssigned).toEqual(before);
    act(() => { store.setState((s) => ({ projects: { ...s.projects, d: project('d') } })); });
    renderHook(() => useAssignProjectAccents(), { wrapper: ({ children }: { children: React.ReactNode }) => <IdxProvider store={store} client={createFakeHost()}>{children}</IdxProvider> });
    const after = usePrefs.getState().accentAssigned;
    for (const id of ['a', 'b', 'c']) expect(after[id]).toBe(before[id]);
    expect(Object.keys(after)).toContain('d');
  });
  it('a picked colour wins over the assigned one, and Automatic goes back to the assigned one', () => {
    mount([project('a'), project('b')]);
    const assigned = usePrefs.getState().accentAssigned['a']!;
    const pick = assigned === 4 ? 5 : 4;
    act(() => { setProjectAccent('a', pick); });
    expect(renderHook(() => useProjectAccent('a')).result.current).toMatchObject({ slot: pick, chosen: true });
    act(() => { setProjectAccent('a', null); });
    expect(renderHook(() => useProjectAccent('a')).result.current).toMatchObject({ slot: usePrefs.getState().accentAssigned['a'], chosen: false });
  });
});
