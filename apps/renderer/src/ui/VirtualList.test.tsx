import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { VirtualList, visibleRange } from './VirtualList';

describe('VirtualList (IDX-76)', () => {
  it('visibleRange covers the viewport plus overscan, clamped to the list', () => {
    expect(visibleRange(500, 50, 0, 500, 2)).toEqual({ start: 0, end: 12 });
    expect(visibleRange(500, 50, 1000, 500, 2)).toEqual({ start: 18, end: 32 });
    expect(visibleRange(10, 50, 0, 500, 8)).toEqual({ start: 0, end: 10 });
    expect(visibleRange(0, 50, 0, 500)).toEqual({ start: 0, end: 0 });
  });
  it('renders only a window of 500 rows and reserves the full height', () => {
    const items = Array.from({ length: 500 }, (_, i) => `row ${i}`);
    const { container } = render(<VirtualList items={items} rowPx={40} label="Rows" getKey={(x) => x} renderRow={(x) => <span>{x}</span>} />);
    const list = screen.getByRole('list', { name: 'Rows' });
    expect(list.dataset.virtual).toBe('true');
    expect(Number(list.dataset.rendered)).toBeLessThan(60);
    expect((container.querySelector('[data-virtual] > div') as HTMLElement).style.height).toBe(`${500 * 40}px`);
  });
  it('a short list renders every row as plain DOM', () => {
    render(<VirtualList items={['a', 'b']} rowPx={40} label="Rows" getKey={(x) => x} renderRow={(x) => <span>{x}</span>} />);
    expect(screen.getByText('a')).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Rows' }).dataset.virtual).toBeUndefined();
  });
});
