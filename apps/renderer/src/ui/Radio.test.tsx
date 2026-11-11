import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Radio, RadioGroup } from './Radio';

afterEach(cleanup);

function Accounts({ disabledId }: { disabledId?: string }) {
  const [v, setV] = useState('a');
  return (
    <RadioGroup label="Account">
      {['a', 'b', 'c', 'd'].map((id) => (
        <label key={id} className="flex items-center gap-2">
          <Radio value={id} checked={v === id} disabled={id === disabledId} onChange={() => setV(id)} />
          <span>{`Account ${id}`}</span>
        </label>
      ))}
    </RadioGroup>
  );
}

describe('Radio and RadioGroup (IDX-1164 K6)', () => {
  it('is a real radio inside a named radio group; every radio of the group shares one name', () => {
    render(<Accounts />);
    expect(screen.getByRole('radiogroup', { name: 'Account' })).toBeInTheDocument();
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(4);
    expect(radios[0]).toBeChecked();
    expect(radios[1]).not.toBeChecked();
    expect(new Set(radios.map((r) => r.getAttribute('name'))).size).toBe(1);
    expect(radios[0]!.getAttribute('name')).toBeTruthy();
  });
  it('carries the kit marks and the drawn disc (not the browser one)', () => {
    render(<Radio aria-label="Pick" name="r" />);
    const el = document.querySelector('[data-kit="radio"]')!;
    expect(el).toHaveAttribute('data-variant', 'radio');
    expect(el).toHaveAttribute('data-size', 'xs');
    expect(el.className).toMatch(/focus-ring-within/);
    expect(el.querySelector('input')!.className).toMatch(/appearance-none/);
  });
  it('Tab reaches the chosen radio only; the arrow keys move AND choose, wrap, and skip a disabled one', async () => {
    const user = userEvent.setup();
    render(<><button type="button">before</button><Accounts disabledId="b" /><button type="button">after</button></>);
    const [a, b, c, d] = screen.getAllByRole('radio') as HTMLInputElement[];
    await user.tab(); // before
    await user.tab(); // the chosen radio (one tab stop for the whole group)
    expect(a).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(c).toHaveFocus();
    expect(c).toBeChecked();
    expect(b).not.toBeChecked();
    await user.keyboard('{ArrowDown}');
    expect(d).toHaveFocus();
    await user.keyboard('{ArrowDown}'); // wraps
    expect(a).toHaveFocus();
    expect(a).toBeChecked();
    await user.keyboard('{ArrowUp}'); // wraps back
    expect(d).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'after' })).toHaveFocus();
  });
  it('a click on the label chooses; a disabled radio does not change', async () => {
    const user = userEvent.setup();
    render(<Accounts disabledId="c" />);
    await user.click(screen.getByText('Account b'));
    expect(screen.getByRole('radio', { name: 'Account b' })).toBeChecked();
    await user.click(screen.getByText('Account c'));
    expect(screen.getByRole('radio', { name: 'Account c' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'Account c' })).toBeDisabled();
  });
  it('draws rest, hover, pressed, selected and disabled from tokens (no gradient, no glow)', () => {
    render(<Radio aria-label="Pick" name="r" />);
    const disc = document.querySelector('[data-kit="radio"] > span')!;
    const c = disc.className;
    expect(c).toMatch(/group-hover\/radio:bg-overlay-hover/);
    expect(c).toMatch(/group-active\/radio:bg-overlay-pressed/);
    expect(c).toMatch(/peer-checked:bg-primary/);
    expect(c).toMatch(/group-hover\/radio:bg-primary-hover/);
    expect(c).toMatch(/group-active\/radio:bg-primary-pressed/);
    expect(c).not.toMatch(/gradient|shadow|ring-/);
    cleanup();
    render(<Radio aria-label="Pick" name="r" disabled />);
    expect(document.querySelector('[data-kit="radio"]')!.className).toMatch(/opacity-\(--idx-effect-disabled-opacity\)/);
    expect(screen.getByRole('radio')).toBeDisabled();
  });
  it('a horizontal group lays out in a row', () => {
    render(<RadioGroup label="Mode" orientation="horizontal"><Radio aria-label="A" /></RadioGroup>);
    expect(document.querySelector('[data-kit="radio-group"]')).toHaveAttribute('data-variant', 'horizontal');
  });
});
