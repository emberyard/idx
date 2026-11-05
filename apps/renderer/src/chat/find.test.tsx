import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { findRanges } from './find';
import { FindBar } from './FindBar';

function dom(html: string): HTMLElement {
  const d = document.createElement('div');
  d.innerHTML = html;
  return d;
}

describe('findRanges', () => {
  it('finds every case-insensitive match across text nodes, in document order', () => {
    const root = dom('<p>Rename the <b>screenshots</b></p><p>rename again, RENAME</p>');
    const r = findRanges(root, 'rename');
    expect(r.map((x) => x.toString())).toEqual(['Rename', 'rename', 'RENAME']);
  });
  it('skips controls marked data-find-ignore and returns nothing for blank queries', () => {
    const root = dom('<p>copy</p><div data-find-ignore><button>Copy</button></div>');
    expect(findRanges(root, 'copy')).toHaveLength(1);
    expect(findRanges(root, '   ')).toEqual([]);
  });
  it('overlapping occurrences are counted once each, left to right', () => {
    expect(findRanges(dom('<p>aaaa</p>'), 'aa').map((r) => [r.startOffset, r.endOffset])).toEqual([[0, 2], [2, 4]]);
  });
});

function Harness({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <>
      <div ref={ref} role="log"><p>alpha beta</p><p>beta gamma beta</p></div>
      <FindBar scope={ref} version={0} onClose={onClose} />
    </>
  );
}

describe('FindBar (⌘F, audit Next)', () => {
  it('counts matches, steps with Enter / ⇧Enter (wrapping), scrolls the current one into view', async () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    const user = userEvent.setup();
    render(<Harness onClose={() => {}} />);
    const box = screen.getByRole('searchbox', { name: 'Find in transcript' });
    expect(box).toHaveFocus();
    await user.type(box, 'beta');
    expect(screen.getByRole('status')).toHaveTextContent('1 of 3');
    await user.keyboard('{Enter}');
    expect(screen.getByRole('status')).toHaveTextContent('2 of 3');
    await user.keyboard('{Enter}{Enter}');
    expect(screen.getByRole('status')).toHaveTextContent('1 of 3');
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(screen.getByRole('status')).toHaveTextContent('3 of 3');
    expect(scroll).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Previous match' }));
    expect(screen.getByRole('status')).toHaveTextContent('2 of 3');
  });
  it('says No matches, and Esc closes', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<Harness onClose={onClose} />);
    await user.type(screen.getByRole('searchbox', { name: 'Find in transcript' }), 'zeta');
    expect(screen.getByRole('status')).toHaveTextContent('No matches');
    act(() => { fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' }); });
    expect(onClose).toHaveBeenCalled();
  });
  it('new streamed text under an open bar updates the count but never scrolls or resets the active match', async () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    const user = userEvent.setup();
    function Live({ extra }: { extra: number }) {
      const ref = useRef<HTMLDivElement>(null);
      return (
        <>
          <div ref={ref} role="log"><p>alpha beta</p><p>beta gamma beta</p>{Array.from({ length: extra }, (_, i) => <p key={i}>more beta {i}</p>)}</div>
          <FindBar scope={ref} version={extra} onClose={() => {}} />
        </>
      );
    }
    const { rerender } = render(<Live extra={0} />);
    await user.type(screen.getByRole('searchbox', { name: 'Find in transcript' }), 'beta');
    await user.keyboard('{Enter}');
    expect(screen.getByRole('status')).toHaveTextContent('2 of 3');
    scroll.mockClear();
    for (let k = 1; k <= 5; k++) rerender(<Live extra={k} />);
    expect(screen.getByRole('status')).toHaveTextContent('2 of 8');
    expect(scroll).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(scroll).toHaveBeenCalledTimes(1);
  });
});
