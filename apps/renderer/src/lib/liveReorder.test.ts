import { afterEach, describe, expect, it, vi } from 'vitest';
import { dropTo, liveReorder, planReorder, type Span } from './liveReorder';

const col: Span[] = [{ start: 0, end: 30 }, { start: 32, end: 62 }, { start: 64, end: 94 }, { start: 96, end: 126 }];

describe('ticket 415 planReorder (pure geometry)', () => {
  it('a pointer inside the dragged row changes nothing', () => {
    expect(planReorder(col, 1, 45)).toEqual({ target: 1, shifts: [0, 0, 0, 0] });
  });
  it('dragging down past a row slides that row up by the dragged size + gap and the dragged slot down onto its place', () => {
    const r = planReorder(col, 0, 80);
    expect(r.target).toBe(2);
    expect(r.shifts).toEqual([64, -32, -32, 0]);
  });
  it('dragging up slides the rows it passes down', () => {
    const r = planReorder(col, 3, 10);
    expect(r.target).toBe(0);
    expect(r.shifts).toEqual([32, 32, 32, -96]);
  });
  it('works with rows of different sizes (tabs)', () => {
    const tabs: Span[] = [{ start: 0, end: 100 }, { start: 106, end: 146 }, { start: 152, end: 252 }];
    const r = planReorder(tabs, 0, 210);
    expect(r.target).toBe(2);
    expect(r.shifts).toEqual([152, -106, -106]);
  });
});

describe('ticket 415 dropTo', () => {
  it('names the row it lands before, or the last row when it goes to the end', () => {
    expect(dropTo(['a', 'b', 'c'], 0, 0)).toEqual({ before: 'b' });
    expect(dropTo(['a', 'b', 'c'], 0, 1)).toEqual({ before: 'c' });
    expect(dropTo(['a', 'b', 'c'], 0, 2)).toEqual({ after: 'c' });
    expect(dropTo(['a'], 0, 0)).toBeNull();
  });
});

describe('ticket 415 liveReorder (DOM)', () => {
  afterEach(() => { liveReorder.end(); document.body.innerHTML = ''; vi.useRealTimers(); });
  const build = (n = 4) => {
    const root = document.createElement('div');
    const els = Array.from({ length: n }, (_, i) => {
      const el = document.createElement('div');
      el.dataset.id = String.fromCharCode(97 + i);
      el.getBoundingClientRect = () => ({ top: i * 32, bottom: i * 32 + 30, left: 0, right: 100, width: 100, height: 30, x: 0, y: i * 32, toJSON: () => ({}) });
      root.append(el);
      return el;
    });
    document.body.append(root);
    return els;
  };
  const over = (y: number) => window.dispatchEvent(Object.assign(new Event('dragover', { cancelable: true }), { clientY: y, clientX: 0 }));

  it('moves the other rows with a transform while the pointer is dragged, and the final order is the one the gap showed', () => {
    const els = build();
    expect(liveReorder.begin({ items: () => els, ids: (e) => e.dataset.id!, draggedId: 'a', axis: 'y' })).toBe(true);
    expect(els[1]!.style.transition).toContain('var(--idx-motion-base)');
    over(10); // first sample: no movement yet
    expect(els.map((e) => e.style.transform)).toEqual(['', '', '', '']);
    over(80); // past b and c
    expect(els.map((e) => e.style.transform)).toEqual(['translateY(64px)', 'translateY(-32px)', 'translateY(-32px)', '']);
    expect(els[0]).toHaveAttribute('data-live-dragged');
    expect(liveReorder.moved()).toBe(true);
    expect(liveReorder.result()).toEqual({ before: 'd' });
    over(115); // past d too
    expect(liveReorder.result()).toEqual({ after: 'd' });
    over(10); // and back
    expect(els.every((e) => e.style.transform === '')).toBe(true);
    expect(liveReorder.moved()).toBe(false);
  });

  it('clears every transform on dragend and a late event never reads the old result', () => {
    const els = build();
    liveReorder.begin({ items: () => els, ids: (e) => e.dataset.id!, draggedId: 'b', axis: 'y' });
    over(40); over(120);
    expect(els.some((e) => e.style.transform !== '')).toBe(true);
    window.dispatchEvent(new Event('dragend'));
    expect(els.every((e) => e.style.transform === '')).toBe(true);
    expect(els.some((e) => e.hasAttribute('data-live-reorder'))).toBe(false);
    expect(liveReorder.result()).toBeNull();
  });

  it('a list of one row does not start', () => {
    const els = build(1);
    expect(liveReorder.begin({ items: () => els, ids: (e) => e.dataset.id!, draggedId: 'a', axis: 'y' })).toBe(false);
  });

  it('scrolls the list when the pointer is near its edge, and the target follows the scroll', () => {
    vi.useFakeTimers();
    const els = build(12);
    const scroller = els[0]!.parentElement!;
    scroller.style.overflowY = 'auto';
    Object.defineProperty(scroller, 'scrollHeight', { value: 400, configurable: true });
    Object.defineProperty(scroller, 'clientHeight', { value: 100, configurable: true });
    scroller.getBoundingClientRect = () => ({ top: 0, bottom: 100, left: 0, right: 100, width: 100, height: 100, x: 0, y: 0, toJSON: () => ({}) });
    const raf: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { raf.push(cb); return raf.length; });
    liveReorder.begin({ items: () => els, ids: (e) => e.dataset.id!, draggedId: 'a', axis: 'y' });
    over(5); over(96); // 4 px from the bottom edge
    const before = scroller.scrollTop;
    raf.shift()?.(0);
    expect(scroller.scrollTop).toBeGreaterThan(before);
    vi.unstubAllGlobals();
  });
});
