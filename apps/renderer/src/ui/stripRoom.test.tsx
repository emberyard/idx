import { render } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installResizeObserver } from '../test/resizeObserver';
import { useStripRoom } from './TabOverflow';

function Moving({ where, onRoom }: { where: 'a' | 'b'; onRoom(room: number): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const { room } = useStripRoom(ref);
  onRoom(room);
  // The same strip drawn in another place (the row moves into a group's header): a new element.
  return where === 'a' ? <section><div ref={ref} data-strip="a" /></section> : <aside><div ref={ref} data-strip="b" /></aside>;
}

function Strip({ n, onRoom }: { n: number; onRoom(room: number): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const { room } = useStripRoom(ref);
  onRoom(room);
  const [, force] = useState(0);
  return <div ref={ref} data-strip onClick={() => force((x) => x + 1)}>{Array.from({ length: n }, (_, i) => <span key={i}>{i}</span>)}</div>;
}

describe('ticket 1352: a tab strip learns its room from the resize observer, never by reading layout on a render', () => {
  let ro: ReturnType<typeof installResizeObserver>;
  afterEach(() => { ro.restore(); vi.restoreAllMocks(); });
  it('re-renders read no width; the observer\'s report sets the room', () => {
    ro = installResizeObserver();
    const reads = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(999);
    const offset = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(999);
    let room = -1;
    const { rerender } = render(<Strip n={2} onRoom={(r) => { room = r; }} />);
    for (let i = 3; i < 8; i++) rerender(<Strip n={i} onRoom={(r) => { room = r; }} />);
    expect(reads).not.toHaveBeenCalled();
    expect(offset).not.toHaveBeenCalled();
    ro.resizeAll(320, (el) => el.hasAttribute('data-strip'));
    expect(room).toBe(320);
  });
  it('a strip drawn again as a new element is observed again (its room follows the new one)', () => {
    ro = installResizeObserver();
    let room = -1;
    const { rerender } = render(<Moving where="a" onRoom={(r) => { room = r; }} />);
    ro.resizeAll(300, (el) => el.getAttribute('data-strip') === 'a');
    expect(room).toBe(300);
    rerender(<Moving where="b" onRoom={(r) => { room = r; }} />);
    ro.resizeAll(140, (el) => el.getAttribute('data-strip') === 'b');
    expect(room).toBe(140);
  });
});
