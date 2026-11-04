import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LAYOUT, RENDERER } from '#config';
import { afterEach, describe, expect, it } from 'vitest';
import { WindowsTip } from './WindowsTip';

const setHeight = (h: number) => Object.defineProperty(window, 'innerHeight', { configurable: true, value: h });
afterEach(() => { localStorage.clear(); setHeight(768); });

describe('sidebar windows tip (ticket 204)', () => {
  it('a tall window shows the three lines; the title row collapses them and the choice is remembered', async () => {
    setHeight(LAYOUT.windowsTipMinHeight + 100);
    const user = userEvent.setup();
    const { unmount } = render(<WindowsTip />);
    const toggle = screen.getByRole('button', { name: /Use more than one window/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/pops out a chat or terminal/)).toBeInTheDocument();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/pops out a chat or terminal/)).toBeNull();
    expect(localStorage.getItem(RENDERER.storage.windowsTipCollapsed)).toBe('closed');
    unmount();
    render(<WindowsTip />);
    expect(screen.queryByText(/pops out a chat or terminal/)).toBeNull(); // still collapsed after a relaunch
  });
  it('a short window starts collapsed, unless the user opened it', async () => {
    setHeight(LAYOUT.windowsTipMinHeight - 100);
    const user = userEvent.setup();
    render(<WindowsTip />);
    const toggle = screen.getByRole('button', { name: /Use more than one window/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(screen.getByText(/pops out a chat or terminal/)).toBeInTheDocument();
    expect(localStorage.getItem(RENDERER.storage.windowsTipCollapsed)).toBe('open');
  });
  it('IDX-577: at 1440x900 the tip is one title line, so it never takes the lower sidebar rows', () => {
    setHeight(900);
    render(<WindowsTip />);
    expect(screen.getByRole('button', { name: /Use more than one window/ })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/pops out a chat or terminal/)).toBeNull();
  });
  it('Dismiss still removes the card for good', async () => {
    const user = userEvent.setup();
    render(<WindowsTip />);
    await user.click(screen.getByRole('button', { name: 'Dismiss tip' }));
    expect(screen.queryByRole('complementary', { name: 'Tip: windows' })).toBeNull();
    expect(localStorage.getItem(RENDERER.storage.windowsTipDismissed)).not.toBeNull();
  });
  it('ticket 879: shown once: a tip first seen in an earlier launch or window does not come back', () => {
    localStorage.setItem(RENDERER.storage.windowsTipSeen, String(Date.now() - 60_000));
    render(<WindowsTip />);
    expect(screen.queryByRole('complementary', { name: 'Tip: windows' })).toBeNull();
  });
  it('ticket 879: the first time it shows, it records that it was seen', () => {
    render(<WindowsTip />);
    expect(screen.getByRole('complementary', { name: 'Tip: windows' })).toBeInTheDocument();
    expect(Number(localStorage.getItem(RENDERER.storage.windowsTipSeen))).toBeGreaterThan(0);
  });
});
