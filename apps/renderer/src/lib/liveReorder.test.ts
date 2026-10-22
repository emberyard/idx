import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIVE_REORDER } from '#config';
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
    expect(els[1]!.style.transition).toBe(''); // nothing is written to the page until the pointer really moves
    over(10); // first sample: no movement yet
    expect(els.map((e) => e.style.transform)).toEqual(['', '', '', '']);
    expect(els.some((e) => e.hasAttribute('data-live-reorder'))).toBe(false);
    over(80); // past b and c
    expect(els[1]!.style.transition).toContain('var(--idx-motion-base)');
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

  it('a cancelled drag (dragend with no drop) glides every item back and only then removes its marks', () => {
    vi.useFakeTimers();
    const els = build();
    liveReorder.begin({ items: () => els, ids: (e) => e.dataset.id!, draggedId: 'b', axis: 'y' });
    over(40); over(120);
    expect(els.some((e) => e.style.transform !== '')).toBe(true);
    window.dispatchEvent(new Event('dragend'));
    expect(els.every((e) => e.style.transform === '')).toBe(true); // the transition carries them home
    expect(els.every((e) => e.hasAttribute('data-live-reorder'))).toBe(true); // marks (and the transition) stay for the glide
    expect(liveReorder.result()).toBeNull(); // a late event never reads the old result
    vi.advanceTimersByTime(LIVE_REORDER.commitWaitMs + LIVE_REORDER.returnSlackMs + 1);
    expect(els.some((e) => e.hasAttribute('data-live-reorder') || e.hasAttribute('data-live-dragged'))).toBe(false);
  });

  it('a drop that changes the order keeps the transforms until the new order has rendered, then clears them in that moment', () => {
    vi.useFakeTimers();
    const els = build();
    const root = els[0]!.parentElement!;
    const items = () => [...root.children] as HTMLElement[];
    liveReorder.begin({ items, ids: (e) => e.dataset.id!, draggedId: 'a', axis: 'y' });
    over(10); over(80);
    window.dispatchEvent(new Event('drop'));
    vi.advanceTimersByTime(1); // the list's own drop handler has run; the store has not rendered yet
    expect(els.some((e) => e.style.transform !== '')).toBe(true);
    expect(els[0]).toHaveAttribute('data-live-dragged');
    root.append(els[0]!); // the new order renders (a moved after c)
    vi.advanceTimersByTime(40);
    expect(els.every((e) => e.style.transform === '')).toBe(true);
    expect(els.some((e) => e.hasAttribute('data-live-reorder'))).toBe(false);
  });

  it('a drop whose order never renders is released after the hold limit', () => {
    vi.useFakeTimers();
    const els = build();
    liveReorder.begin({ items: () => els, ids: (e) => e.dataset.id!, draggedId: 'a', axis: 'y' });
    over(10); over(80);
    window.dispatchEvent(new Event('drop'));
    vi.advanceTimersByTime(LIVE_REORDER.commitWaitMs + 100);
    expect(els.every((e) => e.style.transform === '' && !e.hasAttribute('data-live-reorder'))).toBe(true);
  });

  it('writes a transform only when it changes (no rewrite per pointer move)', () => {
    const els = build();
    liveReorder.begin({ items: () => els, ids: (e) => e.dataset.id!, draggedId: 'a', axis: 'y' });
    over(10); over(80);
    const spy = vi.fn();
    Object.defineProperty(els[1]!.style, 'transform', { set: spy, get: () => 'translateY(-32px)', configurable: true });
    over(82); over(85); over(88);
    expect(spy).not.toHaveBeenCalled();
  });

  it('a pointer that strays off the list across its axis returns every item to rest', () => {
    const els = build();
    liveReorder.begin({ items: () => els, ids: (e) => e.dataset.id!, draggedId: 'a', axis: 'y' });
    over(10); over(80);
    expect(liveReorder.moved()).toBe(true);
    window.dispatchEvent(Object.assign(new Event('dragover', { cancelable: true }), { clientY: 80, clientX: 100 + LIVE_REORDER.crossSlackPx + 10 }));
    expect(els.every((e) => e.style.transform === '')).toBe(true);
    expect(liveReorder.moved()).toBe(false);
  });

  it('the fast glide token is used when asked (the project tab strip)', () => {
    const els = build();
    liveReorder.begin({ items: () => els, ids: (e) => e.dataset.id!, draggedId: 'a', axis: 'y', glide: 'fast' });
    over(10); over(80);
    expect(els[1]!.style.transition).toContain('var(--idx-motion-fast)');
    expect(els[1]!.style.transition).toContain('var(--ease-standard)');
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

  describe('ticket 421 line look (sidebar): calm', () => {
    const lineEl = () => document.querySelector<HTMLElement>('[data-live-line]');
    it('no neighbour ever gets a transform or a transition; the dragged row is lifted and one line shows the landing place', () => {
      const els = build();
      liveReorder.begin({ items: () => els, ids: (e) => e.dataset.id!, draggedId: 'a', axis: 'y', look: 'line' });
      over(10); // no movement yet: nothing on the page
      expect(lineEl()).toBeNull();
      over(80); // past b and c: lands before d
      expect(els.every((e) => e.style.transform === '' && e.style.transition === '')).toBe(true);
      expect(els[0]).toHaveAttribute('data-live-dragged');
      expect(els[0]!.style.opacity).toBe(String(LIVE_REORDER.liftOpacity));
      expect(els.slice(1).every((e) => !e.hasAttribute('data-live-dragged') && e.style.opacity === '')).toBe(true);
      expect(document.querySelectorAll('[data-live-line]')).toHaveLength(1);
      expect(lineEl()!.style.display).toBe('');
      expect(lineEl()!.style.transform).toBe('translateY(95px)'); // the middle of the gap between c (ends 94) and d (starts 96)
      expect(liveReorder.result()).toEqual({ before: 'd' });
      over(10); // back on its own slot: nothing would change, no line
      expect(lineEl()!.style.display).toBe('none');
      over(125); // past the last row
      expect(lineEl()!.style.transform).toBe('translateY(126px)');
      expect(liveReorder.result()).toEqual({ after: 'd' });
    });
    it('the line hides when the pointer is off the rows (past the first / last row, or off the list sideways)', () => {
      const els = build();
      liveReorder.begin({ items: () => els, ids: (e) => e.dataset.id!, draggedId: 'b', axis: 'y', look: 'line' });
      over(40); over(100);
      expect(lineEl()!.style.display).toBe('');
      over(300); // below the last row: no row would take the drop
      expect(lineEl()!.style.display).toBe('none');
      window.dispatchEvent(Object.assign(new Event('dragover', { cancelable: true }), { clientY: 100, clientX: 300 }));
      expect(lineEl()!.style.display).toBe('none');
    });
    it('cancel removes the line and the lift at once; a drop that changes the order holds the lift until the order renders', () => {
      vi.useFakeTimers();
      const els = build();
      const root = els[0]!.parentElement!;
      liveReorder.begin({ items: () => [...root.children] as HTMLElement[], ids: (e) => e.dataset.id!, draggedId: 'a', axis: 'y', look: 'line' });
      over(10); over(80);
      window.dispatchEvent(new Event('dragend'));
      expect(lineEl()).toBeNull();
      expect(els[0]!.hasAttribute('data-live-dragged') || els[0]!.style.opacity !== '').toBe(false);
      liveReorder.begin({ items: () => [...root.children] as HTMLElement[], ids: (e) => e.dataset.id!, draggedId: 'a', axis: 'y', look: 'line' });
      over(10); over(80);
      window.dispatchEvent(new Event('drop'));
      vi.advanceTimersByTime(1);
      expect(lineEl()).not.toBeNull(); // held until the new order renders
      root.append(els[0]!);
      vi.advanceTimersByTime(40);
      expect(lineEl()).toBeNull();
      expect(els.some((e) => e.hasAttribute('data-live-dragged') || e.style.opacity !== '')).toBe(false);
    });
  });
});
