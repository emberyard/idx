import { render } from '@testing-library/react';
import { useRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useHintFits } from './toolbarFit';

function Toolbar({ label, other }: { label: string; other: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useHintFits(ref);
  return <div ref={ref} data-other={other}><span data-picker>{label}</span></div>;
}

describe('useHintFits', () => {
  it('measures (forced layout) only when the toolbar labels change, not on every render', () => {
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect');
    try {
      const { rerender } = render(<Toolbar label="Model: a" other={0} />);
      const first = spy.mock.calls.length;
      expect(first).toBeGreaterThan(0);
      for (let i = 1; i <= 20; i++) rerender(<Toolbar label="Model: a" other={i} />); // keystrokes, streamed messages
      expect(spy.mock.calls.length).toBe(first);
      rerender(<Toolbar label="Model: b" other={21} />);
      expect(spy.mock.calls.length).toBeGreaterThan(first);
    } finally { spy.mockRestore(); }
  });
});
