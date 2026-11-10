import { ease, motion } from '@idx/tokens';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockMatchMedia } from '../test/media';
import { flip, planFlip, play, snapshot } from './flip';

describe('planFlip (pure)', () => {
  it('moves only what jumped more than its parent, by the difference', () => {
    // column moved 300, its centred child moved 150 (so it needs -150 on top of the column's slide), a header item stayed (needs -300)
    const moves = planFlip([
      { id: 0, parent: null, before: 300, after: 0 },
      { id: 1, parent: 0, before: 590, after: 440 },
      { id: 2, parent: 0, before: 1500, after: 1500 },
      { id: 3, parent: 0, before: 300, after: 0 },
    ]);
    expect(moves).toEqual([{ id: 0, dx: 300 }, { id: 1, dx: -150 }, { id: 2, dx: -300 }]);
  });
  it('ignores a jump under 2 px', () => {
    expect(planFlip([{ id: 0, parent: null, before: 10, after: 9 }])).toEqual([]);
  });
});

describe('flip (DOM)', () => {
  let animate: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    mockMatchMedia(() => false);
    animate = vi.fn(() => ({ addEventListener: vi.fn(), cancel: vi.fn() }));
    HTMLElement.prototype.animate = animate as never;
  });
  afterEach(() => { document.body.innerHTML = ''; });
  const rig = () => {
    const col = document.createElement('div');
    const inner = document.createElement('div');
    col.append(inner); document.body.append(col);
    let x = 400;
    col.getBoundingClientRect = () => ({ x, y: 0, width: 100, height: 100 }) as DOMRect;
    inner.getBoundingClientRect = () => ({ x: x + 10, y: 0, width: 10, height: 10 }) as DOMRect;
    return { col, inner, move: (to: number) => { x = to; } };
  };
  it('slides what moved by transform only, with the token duration and curve', () => {
    const { col, move } = rig();
    flip([col], () => move(100));
    expect(animate).toHaveBeenCalledTimes(1);
    const [frames, opts] = animate.mock.calls[0]!;
    expect(frames).toEqual([{ transform: 'translate(300px, 0px)' }, { transform: 'translate(0px, 0px)' }]);
    expect(opts).toEqual({ duration: Number.parseFloat(motion.slow), easing: ease.drawer });
  });
  it('leaving uses the base duration and the standard curve', () => {
    const { col, move } = rig();
    flip([col], () => move(100), { ms: 'base', curve: 'standard' });
    expect(animate.mock.calls[0]![1]).toEqual({ duration: Number.parseFloat(motion.base), easing: ease.standard });
  });
  it('plays nothing under reduced motion, or for a jump under 2 px', () => {
    const a = rig();
    mockMatchMedia((q) => q.includes('reduce'));
    flip([a.col], () => a.move(100));
    expect(animate).not.toHaveBeenCalled();
    mockMatchMedia(() => false);
    const b = rig();
    flip([b.col], () => b.move(401));
    expect(animate).not.toHaveBeenCalled();
  });
  it('skips a detached node', () => {
    const { col } = rig();
    const before = snapshot([col]);
    col.remove();
    expect(play(before)).toBe(0);
  });
});
