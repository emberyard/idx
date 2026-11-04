import { act, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Popover } from './ChatStatus';

// ticket 926 (audit c033): opening a popover closes the one already open.
function Two() {
  const a = useRef<HTMLButtonElement>(null);
  const b = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState({ a: false, b: false });
  return (
    <>
      <button ref={a} onClick={() => setOpen((o) => ({ ...o, a: true }))}>A</button>
      <button ref={b} onClick={() => setOpen((o) => ({ ...o, b: true }))}>B</button>
      <Popover anchor={a} open={open.a} onClose={() => setOpen((o) => ({ ...o, a: false }))} label="Pop A">a</Popover>
      <Popover anchor={b} open={open.b} onClose={() => setOpen((o) => ({ ...o, b: false }))} label="Pop B">b</Popover>
    </>
  );
}

describe('popover layer', () => {
  it('only one popover is open at a time, even when opened without an outside click', () => {
    render(<Two />);
    act(() => screen.getByText('A').click());
    expect(screen.getByRole('dialog', { name: 'Pop A' })).toBeInTheDocument();
    act(() => screen.getByText('B').click());
    expect(screen.queryByRole('dialog', { name: 'Pop A' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Pop B' })).toBeInTheDocument();
  });
});
