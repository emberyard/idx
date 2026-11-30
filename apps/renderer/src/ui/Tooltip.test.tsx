import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Button } from './Button';
import { returnFocus } from './focus';
import { Tooltip } from './Tooltip';

it('shows on focus immediately, on hover after a delay, and describes the trigger', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  render(<Tooltip label="Settings" keys="mod+,"><Button>gear</Button></Tooltip>);
  const btn = screen.getByRole('button', { name: 'gear' });
  await user.hover(btn);
  expect(screen.queryByRole('tooltip')).toBeNull();
  act(() => { vi.advanceTimersByTime(600); });
  const tip = screen.getByRole('tooltip');
  expect(tip).toHaveTextContent('Settings⌘,');
  expect(tip.className).toMatch(/\brounded-md\b/);
  expect(tip.className).toMatch(/\btype-caption\b/);
  expect(tip.querySelector('span')).toHaveClass('whitespace-pre-line');
  await user.unhover(btn);
  expect(screen.queryByRole('tooltip')).toBeNull();
  act(() => btn.focus());
  expect(btn).toHaveAttribute('aria-describedby', screen.getByRole('tooltip').id);
  vi.useRealTimers();
});

// ticket 1191: the kit parts that used to set a browser `title=` show the kit tooltip instead.
it('bare: the child itself is the anchor, keeps its own handlers and ref, and a blank label shows nothing', () => {
  const ref = { current: null as HTMLElement | null };
  const own = vi.fn();
  const { rerender } = render(<div data-testid="row"><Tooltip bare label="Full text"><span ref={ref} onFocus={own} data-testid="seg">seg</span></Tooltip></div>);
  const seg = screen.getByTestId('seg');
  expect(seg.parentElement).toBe(screen.getByTestId('row'));
  expect(ref.current).toBe(seg);
  act(() => { seg.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
  expect(own).toHaveBeenCalled();
  expect(screen.getByRole('tooltip')).toHaveTextContent('Full text');
  expect(seg).toHaveAttribute('aria-describedby', screen.getByRole('tooltip').id);
  expect(seg).not.toHaveAttribute('title');
  rerender(<div data-testid="row"><Tooltip bare label=""><span ref={ref} onFocus={own} data-testid="seg">seg</span></Tooltip></div>);
  expect(screen.queryByRole('tooltip')).toBeNull();
});

it('Truncate, StatusGlyph and Fold set no browser title; their hover text is the kit tooltip', async () => {
  const { Truncate } = await import('./Truncate');
  const { StatusGlyph } = await import('./StatusGlyph');
  render(<>
    <Truncate text="Short" full="Short, and the whole long title" data-testid="t" />
    <StatusGlyph kind="done" label="Done" title="Finished an hour ago" />
  </>);
  const t = screen.getByTestId('t');
  const g = screen.getByRole('img', { name: 'Done' });
  expect(t).not.toHaveAttribute('title');
  expect(g).not.toHaveAttribute('title');
  act(() => { t.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
  expect(screen.getByRole('tooltip')).toHaveTextContent('Short, and the whole long title');
  act(() => { t.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
  act(() => { g.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
  expect(screen.getAllByRole('tooltip').some((n) => n.textContent === 'Finished an hour ago')).toBe(true);
});

// ticket 1191 (review of PR 1378): nested anchors (a lane gap inside the day, a CliMark inside a usage row) each get pointerenter.
// One tooltip per window, as the browser title did: the inner anchor wins.
it('nested anchors: hovering the inner one shows exactly one tooltip, the inner one', async () => {
  const { resetTooltipWarmth } = await import('./Tooltip');
  resetTooltipWarmth();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  render(
    <Tooltip bare label="Outer day summary">
      <div data-testid="outer">day<Tooltip bare label="Inner gap"><span data-testid="inner">gap</span></Tooltip></div>
    </Tooltip>,
  );
  await user.hover(screen.getByTestId('inner'));
  act(() => { vi.advanceTimersByTime(1000); });
  const tips = screen.getAllByRole('tooltip');
  expect(tips).toHaveLength(1);
  expect(tips[0]).toHaveTextContent('Inner gap');
  await user.unhover(screen.getByTestId('inner'));
  // Keyboard focus bubbles inner to outer: the inner anchor still wins.
  act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' })); screen.getByTestId('inner').dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
  expect(screen.getAllByRole('tooltip').filter((n) => !n.hasAttribute('data-closing'))).toHaveLength(1);
  expect(screen.getAllByRole('tooltip').find((n) => !n.hasAttribute('data-closing'))).toHaveTextContent('Inner gap');
  vi.useRealTimers();
});

it('describe: false shows the tooltip but adds no aria-describedby (the anchor already carries the words)', () => {
  render(<Tooltip bare describe={false} label="Merge when checks pass"><button type="button" aria-description="Merge when checks pass">Merge</button></Tooltip>);
  const btn = screen.getByRole('button', { name: 'Merge' });
  act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' })); btn.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
  expect(screen.getByRole('tooltip')).toHaveTextContent('Merge when checks pass');
  expect(btn).not.toHaveAttribute('aria-describedby');
});

// ticket 1551: Esc on a menu hands focus back to its button; the tip that popped up on that stood over the Browser page and froze it as a still.
it('a focus a closing layer hands back shows no tip; the same control reached by the keyboard does', () => {
  render(<Tooltip label="More browser actions"><Button>more</Button></Tooltip>);
  const btn = screen.getByRole('button', { name: 'more' });
  act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); returnFocus(btn); });
  expect(document.activeElement).toBe(btn);
  expect(screen.queryByRole('tooltip')).toBeNull();
  act(() => btn.blur());
  act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' })); btn.focus(); });
  expect(screen.getByRole('tooltip')).toHaveTextContent('More browser actions');
});
