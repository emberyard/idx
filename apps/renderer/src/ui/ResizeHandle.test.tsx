import { LAYOUT } from '#config';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ResizeHandle, type ResizeHandleProps } from './ResizeHandle';

function Harness(p: Partial<ResizeHandleProps> & { start?: number; onValue?: (v: number) => void }) {
  const [v, setV] = useState(p.start ?? 300);
  return (
    <ResizeHandle orientation={p.orientation ?? 'vertical'} label="Resize thing" value={v} min={p.min ?? 200} max={p.max ?? 420}
      defaultValue={p.defaultValue ?? 256} direction={p.direction ?? 1}
      onChange={(n) => { setV(n); p.onValue?.(n); }} {...(p.onDragChange ? { onDragChange: p.onDragChange } : {})} />
  );
}
const handle = () => screen.getByRole('separator', { name: 'Resize thing' });

describe('ResizeHandle', () => {
  it('is an accessible, focusable separator with its value and bounds', () => {
    render(<Harness orientation="horizontal" />);
    const h = handle();
    expect(h).toHaveAttribute('aria-orientation', 'horizontal');
    expect(h).toHaveAttribute('aria-valuenow', '300');
    expect(h).toHaveAttribute('aria-valuemin', '200');
    expect(h).toHaveAttribute('aria-valuemax', '420');
    expect(h).toHaveAttribute('tabindex', '-1'); // IDX-1183: not a Tab stop (UX-60)
    expect(h).toHaveClass('cursor-row-resize', 'h-resize-handle');
  });

  it('drags along x (direction +1), clamps to the bounds and reports drag start/end', () => {
    const onDragChange = vi.fn();
    render(<Harness onDragChange={onDragChange} />);
    const h = handle();
    expect(h).toHaveClass('cursor-col-resize', 'w-resize-handle');
    fireEvent.pointerDown(h, { clientX: 100, pointerId: 1, button: 0 });
    expect(onDragChange).toHaveBeenLastCalledWith(true);
    expect(document.documentElement.dataset.resizing).toBe('col');
    fireEvent.pointerMove(h, { clientX: 140, pointerId: 1 });
    expect(h).toHaveAttribute('aria-valuenow', '340');
    fireEvent.pointerMove(h, { clientX: 900, pointerId: 1 });
    expect(h).toHaveAttribute('aria-valuenow', '420');
    fireEvent.pointerMove(h, { clientX: -900, pointerId: 1 });
    expect(h).toHaveAttribute('aria-valuenow', '200');
    fireEvent.pointerMove(h, { clientX: 500, pointerId: 2 }); // another pointer is ignored
    expect(h).toHaveAttribute('aria-valuenow', '200');
    fireEvent.pointerUp(h, { pointerId: 1 });
    expect(onDragChange).toHaveBeenLastCalledWith(false);
    expect(document.documentElement.dataset.resizing).toBeUndefined();
    fireEvent.pointerMove(h, { clientX: 300, pointerId: 1 }); // not dragging any more
    expect(h).toHaveAttribute('aria-valuenow', '200');
  });

  it('a pointer down focuses the handle, and unmounting mid-drag ends the drag', () => {
    const onDragChange = vi.fn();
    const view = render(<Harness onDragChange={onDragChange} />);
    const h = handle();
    fireEvent.pointerDown(h, { clientX: 100, pointerId: 1, button: 0 });
    expect(document.activeElement).toBe(h);
    expect(document.documentElement.dataset.resizing).toBe('col');
    view.unmount();
    expect(document.documentElement.dataset.resizing).toBeUndefined();
    expect(onDragChange).toHaveBeenLastCalledWith(false);
  });

  it('direction -1 grows when dragged left/up (right panel, top edge); right-click does not drag', () => {
    render(<Harness direction={-1} orientation="horizontal" max={600} />);
    const h = handle();
    fireEvent.pointerDown(h, { clientY: 500, pointerId: 1, button: 2 });
    fireEvent.pointerMove(h, { clientY: 400, pointerId: 1 });
    expect(h).toHaveAttribute('aria-valuenow', '300');
    fireEvent.pointerDown(h, { clientY: 500, pointerId: 1, button: 0 });
    expect(document.documentElement.dataset.resizing).toBe('row');
    fireEvent.pointerMove(h, { clientY: 400, pointerId: 1 });
    expect(h).toHaveAttribute('aria-valuenow', '400');
    fireEvent.pointerCancel(h, { pointerId: 1 });
    expect(document.documentElement.dataset.resizing).toBeUndefined();
  });

  it('keyboard: arrows nudge by LAYOUT.handleNudge, Home/End jump to the bounds; double-click resets', async () => {
    const user = userEvent.setup();
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    const h = handle();
    h.focus();
    await user.keyboard('{ArrowRight}');
    expect(h).toHaveAttribute('aria-valuenow', String(300 + LAYOUT.handleNudge));
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(h).toHaveAttribute('aria-valuenow', String(300 - LAYOUT.handleNudge));
    await user.keyboard('{ArrowUp}'); // wrong axis for a vertical bar
    expect(h).toHaveAttribute('aria-valuenow', String(300 - LAYOUT.handleNudge));
    await user.keyboard('{End}');
    expect(h).toHaveAttribute('aria-valuenow', '420');
    await user.keyboard('{Home}');
    expect(h).toHaveAttribute('aria-valuenow', '200');
    await user.dblClick(h);
    expect(h).toHaveAttribute('aria-valuenow', '256');
    expect(onValue).toHaveBeenLastCalledWith(256);
  });

  it('a horizontal handle with direction -1 grows on ArrowUp', async () => {
    const user = userEvent.setup();
    render(<Harness orientation="horizontal" direction={-1} />);
    handle().focus();
    await user.keyboard('{ArrowUp}');
    expect(handle()).toHaveAttribute('aria-valuenow', String(300 + LAYOUT.handleNudge));
  });
});
