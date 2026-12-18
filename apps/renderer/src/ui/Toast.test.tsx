import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { useOverlayStore } from './overlay';
import { useToastSession } from './toastSession';
import { dismissSessionToasts, toast, ToastViewport, toastsVisibleFor, useHintSlotStore, useToasts } from './Toast';

it('IDX-1191: a one-line toast is centred on the card, Needs you keeps its mark, and a plain save does not', () => {
  useToasts.setState({ items: [] });
  render(<ToastViewport />);
  // At most RENDERER.toastMax (3) show at once, so the five tones are checked in two batches.
  act(() => {
    toast({ title: 'Saved', tone: 'neutral' });
    toast({ title: 'Done', tone: 'success' });
    toast({ title: 'Needs you', tone: 'attn' });
  });
  const card = (title: string) => [...document.querySelectorAll('[data-kit="toast"]')].find((c) => c.textContent?.includes(title)) as HTMLElement;
  const neutral = card('Saved');
  expect(neutral.className).toMatch(/\bbg-card\b/);
  expect(neutral.className).toMatch(/\bitems-center\b/);
  expect(neutral.querySelector('[data-toast-mark]')).toBeNull();
  expect(card('Done').querySelector('[data-toast-mark]')).toBeNull();
  expect(card('Needs you').querySelector('[data-toast-mark]')).toHaveAttribute('data-toast-mark', 'attn');
  expect(card('Needs you').querySelector('.sr-only')).toBeNull();
  expect(card('Needs you').textContent).not.toMatch(/Needs you\.\s*Needs you/);
  expect(card('Needs you').querySelector('[data-glyph="answer"]')).not.toBeNull();
  act(() => {
    useToasts.setState({ items: [] });
    toast({ title: 'Heads up', tone: 'warning' });
    toast({ title: 'Could not save', tone: 'error', description: 'The file is in use.' });
  });
  expect(card('Could not save').querySelector('.sr-only')?.textContent).toBe('Error. ');
  expect(card('Heads up').querySelector('[data-toast-mark]')).toHaveAttribute('data-toast-mark', 'warning');
  const error = card('Could not save');
  expect(error.className).toMatch(/\bitems-start\b/);
  expect(error.querySelector('[data-toast-mark]')).toHaveAttribute('data-toast-mark', 'error');
  expect(document.querySelector('[data-toast-region="top"]')!.className).toMatch(/\bw-toast\b/);
  useToasts.setState({ items: [] });
});

it('shows, runs action and auto-dismisses', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const onClick = vi.fn();
  render(<ToastViewport />);
  act(() => { toast({ title: 'Update ready', tone: 'success', action: { label: 'Restart', onClick } }); });
  expect(screen.getByRole('status')).toHaveTextContent('Update ready');
  await userEvent.click(screen.getByRole('button', { name: 'Restart' }));
  expect(onClick).toHaveBeenCalled();
  act(() => { toast({ title: 'Second' }); vi.advanceTimersByTime(6000); });
  expect(useToasts.getState().items).toHaveLength(0);
  vi.useRealTimers();
});

// ticket 218: a bottom tip floats above the chat's composer (it sat on Send/Attach in short windows); no composer = the corner.
it('a bottom tip sits just above the composer slot, right-aligned with it; without a composer it stays in the corner', () => {
  const slot = document.createElement('div');
  slot.dataset.testid = 'composer-slot';
  slot.getBoundingClientRect = () => ({ top: window.innerHeight - 120, bottom: window.innerHeight, left: 100, right: window.innerWidth - 40, width: 0, height: 120, x: 0, y: 0, toJSON: () => ({}) });
  document.body.appendChild(slot);
  render(<ToastViewport />);
  act(() => { toast({ title: 'Tip: Toggle sidebar with ⌘B', placement: 'bottom' }); });
  const region = document.querySelector<HTMLElement>('[data-toast-region="bottom"]')!;
  expect(region.style.bottom).toContain('120px');
  expect(region.style.right).toBe('40px');
  slot.remove();
  act(() => { useToasts.setState({ items: [] }); });
  act(() => { toast({ title: 'Another tip', placement: 'bottom' }); });
  expect(document.querySelector<HTMLElement>('[data-toast-region="bottom"]')!.style.bottom).toBe('');
});

// IDX-492: the slot moved without resizing (splitter at End): the tip follows it and never grows wider than the composer.
it('a bottom tip follows a composer slot that moves without changing size, and is never wider than it', async () => {
  act(() => { useToasts.setState({ items: [] }); });
  let right = 600;
  const slot = document.createElement('div');
  slot.dataset.testid = 'composer-slot';
  slot.getBoundingClientRect = () => ({ top: 700, bottom: 820, left: right - 300, right, width: 300, height: 120, x: 0, y: 0, toJSON: () => ({}) });
  document.body.appendChild(slot);
  render(<ToastViewport />);
  act(() => { toast({ title: 'Tip: Toggle right panel with ⌘J', placement: 'bottom' }); });
  const region = document.querySelector<HTMLElement>('[data-toast-region="bottom"]')!;
  expect(region.style.maxWidth).toBe('300px');
  right = 500;
  await waitFor(() => expect(region.style.right).toBe(`${window.innerWidth - 500}px`));
  slot.remove();
  act(() => { useToasts.setState({ items: [] }); });
});

// IDX-387 (audit V1): no unbounded stack, no repeats, never over the composer.
it('shows at most RENDERER.toastMax toasts, newest first, and drops the oldest one without an action first', () => {
  act(() => { useToasts.setState({ items: [] }); });
  render(<ToastViewport />);
  act(() => {
    toast({ title: 'A', action: { label: 'Undo', onClick: () => {} } });
    toast({ title: 'B' });
    toast({ title: 'C' });
    toast({ title: 'D' });
    toast({ title: 'E' });
  });
  const titles = useToasts.getState().items.map((i) => i.title);
  expect(titles).toEqual(['A', 'D', 'E']);
  expect(screen.getAllByRole('status').map((n) => n.textContent)).toEqual([expect.stringContaining('E'), expect.stringContaining('D'), expect.stringContaining('A')]);
});
it('a repeat of a showing toast replaces it instead of stacking', () => {
  act(() => { useToasts.setState({ items: [] }); });
  act(() => { toast({ title: "Couldn't archive" }); toast({ title: "Couldn't archive" }); toast({ title: "Couldn't archive" }); });
  expect(useToasts.getState().items).toHaveLength(1);
});
it('the default stack floats just above the composer slot, never over the transcript (IDX-1183)', () => {
  act(() => { useToasts.setState({ items: [] }); });
  const slot = document.createElement('div');
  slot.dataset.testid = 'composer-slot';
  slot.getBoundingClientRect = () => ({ top: 400, bottom: 520, left: 0, right: 0, width: 0, height: 120, x: 0, y: 0, toJSON: () => ({}) });
  document.body.appendChild(slot);
  render(<ToastViewport />);
  act(() => { toast({ title: 'One' }); });
  const region = document.querySelector<HTMLElement>('[data-toast-region="top"]')!;
  expect(region.hasAttribute('data-above-composer')).toBe(true);
  expect(region.style.top).toBe('auto');
  expect(region.style.bottom).toContain('px');
  slot.remove();
});

// ticket 388 (audit V2 + K5), ticket 1834: an error toast stays until it is closed
it('an error toast is announced as an alert and stays until closed; a normal one fades', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  act(() => { useToasts.setState({ items: [] }); });
  render(<ToastViewport />);
  act(() => { toast({ title: "Couldn't archive", tone: 'error' }); toast({ title: 'Saved' }); });
  expect(screen.getByRole('alert')).toHaveTextContent("Couldn't archive");
  expect(screen.getByRole('alert')).toHaveAttribute('aria-atomic', 'true');
  expect(screen.getByRole('status')).toHaveTextContent('Saved');
  expect(document.querySelector('[data-toast-region="top"]')).not.toHaveAttribute('aria-live');
  act(() => { vi.advanceTimersByTime(20_000); });
  expect(useToasts.getState().items.map((i) => i.title)).toEqual(["Couldn't archive"]);
  act(() => { vi.advanceTimersByTime(10 * 60_000); });
  expect(useToasts.getState().items.map((i) => i.title)).toEqual(["Couldn't archive"]);
  act(() => { useToasts.getState().dismiss(useToasts.getState().items[0]!.id); });
  act(() => { vi.advanceTimersByTime(2500); });
  expect(useToasts.getState().items).toHaveLength(0);
  vi.useRealTimers();
});

it('ticket 1834: at most toastErrorSticky errors stay; the oldest sticky error goes when another arrives', () => {
  act(() => { useToasts.setState({ items: [] }); });
  act(() => { toast({ title: 'E1', tone: 'error' }); toast({ title: 'E2', tone: 'error' }); toast({ title: 'E3', tone: 'error' }); });
  expect(useToasts.getState().items.map((i) => i.title)).toEqual(['E2', 'E3']);
});

it('ticket 1834: an error never pushes out an attention, warning or undo toast; a quiet one goes first', () => {
  act(() => { useToasts.setState({ items: [] }); });
  act(() => {
    toast({ title: 'Needs', tone: 'attn' });
    toast({ title: 'Warn', tone: 'warning' });
    toast({ title: 'Quiet' });
    toast({ title: 'Err', tone: 'error' });
  });
  expect(useToasts.getState().items.map((i) => i.title).sort()).toEqual(['Err', 'Needs', 'Warn']);
  act(() => { toast({ title: 'Err2', tone: 'error' }); });
  expect(useToasts.getState().items.map((i) => i.title).sort()).toEqual(['Err2', 'Needs', 'Warn']);
});

it('ticket 1834: a toast for a chat that is not on screen takes no slot, and archiving the chat sweeps it', () => {
  act(() => { useToasts.setState({ items: [] }); useToastSession.setState({ present: true, id: 'here' }); });
  act(() => {
    toast({ title: 'Away1', tone: 'error', sessionId: 'away' });
    toast({ title: 'A' });
    toast({ title: 'B' });
    toast({ title: 'C' });
  });
  expect(useToasts.getState().items.map((i) => i.title)).toEqual(['Away1', 'A', 'B', 'C']);
  act(() => { dismissSessionToasts('away'); });
  expect(useToasts.getState().items.some((i) => i.sessionId === 'away' && !i.leaving)).toBe(false);
  act(() => { useToastSession.setState({ present: false, id: null }); });
});

it('ticket 1834: past the cap a quiet notice is pushed out before an error', () => {
  act(() => { useToasts.setState({ items: [] }); });
  act(() => {
    toast({ title: 'Err', tone: 'error' });
    toast({ title: 'A' });
    toast({ title: 'B' });
    toast({ title: 'C' });
  });
  const titles = useToasts.getState().items.map((i) => i.title);
  expect(titles).toContain('Err');
  expect(titles).toHaveLength(3);
});

it('hovering again before the resume window cancels the pending dismiss', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  act(() => { useToasts.setState({ items: [] }); });
  render(<ToastViewport />);
  act(() => { toast({ title: 'Held', durationMs: 1000 }); });
  await userEvent.hover(screen.getByRole('status'));
  act(() => { vi.advanceTimersByTime(1500); });
  expect(screen.getByText('Held')).toBeInTheDocument();
  await userEvent.unhover(screen.getByRole('status'));
  await userEvent.hover(screen.getByRole('status'));
  act(() => { vi.advanceTimersByTime(2500); });
  expect(screen.getByText('Held')).toBeInTheDocument();
  act(() => { useToasts.getState().dismiss(useToasts.getState().items[0]!.id); });
  vi.useRealTimers();
});

// IDX-632 (C4): with a native browser page open, a tip still floats above the composer (never the window corner over Send / Attach),
// stops at the composer's right edge, and its action buttons wrap instead of clipping.
it('with a native page open the tip stays above the composer and inside its right edge, and wraps its actions', () => {
  act(() => { useToasts.setState({ items: [] }); useOverlayStore.setState({ nativeLeft: 900 }); });
  const slot = document.createElement('div');
  slot.dataset.testid = 'composer-slot';
  slot.getBoundingClientRect = () => ({ top: 700, bottom: 820, left: 100, right: 880, width: 780, height: 120, x: 0, y: 0, toJSON: () => ({}) });
  document.body.appendChild(slot);
  render(<ToastViewport />);
  act(() => { toast({ title: 'Still clicking? Switch to project 1–9 with ⌘3', placement: 'bottom', action: { label: 'Show shortcuts', onClick: () => {} }, secondaryAction: { label: 'Turn off all hints', onClick: () => {} } }); });
  const region = document.querySelector<HTMLElement>('[data-toast-region="bottom"]')!;
  expect(region.style.bottom).toContain('calc(');
  expect(region.style.right).toBe(`${Math.max(0, window.innerWidth - 880)}px`);
  expect(region.style.maxWidth).toBe('780px');
  expect(region.querySelector('[data-toast-actions]')!.className).toContain('flex-wrap');
  slot.remove();
  act(() => { useToasts.setState({ items: [] }); useOverlayStore.setState({ nativeLeft: null }); });
});

// IDX-631: a tip over a chat with a Browser page open stays above the composer and never runs under the native page.
it('IDX-631: tipRight keeps the composer edge, clamped to the native page\'s left edge plus a gap', async () => {
  const { tipRight } = await import('./Toast');
  expect(tipRight(40, null, 1440)).toBe(40);
  expect(tipRight(40, 900, 1440, 12)).toBe(552);
  expect(tipRight(700, 900, 1440, 12)).toBe(700);
});

it('IDX-631: the actions row wraps, so a second action is never clipped by a narrow card', () => {
  render(<ToastViewport />);
  act(() => { toast({ title: 'Tip', placement: 'bottom', action: { label: "Don't remind me about this", onClick: () => {} }, secondaryAction: { label: 'Turn off all hints', onClick: () => {} } }); });
  const row = screen.getByRole('button', { name: 'Turn off all hints' }).parentElement!;
  expect(row.className).toContain('flex-wrap');
  act(() => { useToasts.setState({ items: [] }); });
});

it('a shortcut tip is passive: it sits in the sidebar slot, never in a floating region over the composer, and is not drawn with the sidebar hidden', () => {
  useToasts.setState({ items: [] });
  const composer = document.createElement('div');
  composer.dataset.testid = 'composer-slot';
  document.body.appendChild(composer);
  const hintSlot = document.createElement('div');
  hintSlot.dataset.hintSlot = '';
  document.body.appendChild(hintSlot);
  useHintSlotStore.getState().set(hintSlot); // the sidebar registers its slot (ticket 1207)
  render(<ToastViewport />);
  act(() => { toast({ title: 'Tip: Switch project or chat with ⌘P', placement: 'bottom', line: true }); });
  expect(hintSlot.textContent).toContain('Switch project or chat');
  expect(hintSlot.querySelector('[data-kit="toast"]')?.className).not.toMatch(/\bshadow-menu\b/);
  for (const region of document.querySelectorAll('[data-toast-region]')) expect(region.textContent).not.toContain('Switch project or chat');
  expect(composer.textContent).not.toContain('Switch project or chat');
  act(() => { hintSlot.remove(); useHintSlotStore.getState().set(null); toast({ title: 'Tip: Another with ⌘J', placement: 'bottom', line: true }); });
  expect(document.body.textContent).not.toContain('Another with');
  // ticket 1207: the sidebar comes back while the tip is still up: it shows there at once (no new toast needed).
  act(() => { document.body.appendChild(hintSlot); useHintSlotStore.getState().set(hintSlot); });
  expect(hintSlot.textContent).toContain('Another with');
  hintSlot.remove(); act(() => { useHintSlotStore.getState().set(null); });
  composer.remove();
  useToasts.setState({ items: [] });
});

// IDX-1655 (audit 8): a short window shows fewer toasts at once, so they never cover the chat heading or the filters.
it('a 480 px high window shows one toast at once (the newest); a tall one shows RENDERER.toastMax', () => {
  const was = window.innerHeight;
  try {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 480 });
    act(() => { useToasts.setState({ items: [] }); });
    render(<ToastViewport />);
    act(() => { toast({ title: 'A' }); toast({ title: 'B' }); toast({ title: 'C' }); });
    expect(useToasts.getState().items).toHaveLength(3);
    expect(screen.getAllByRole('status').map((n) => n.textContent)).toEqual([expect.stringContaining('C')]);
    // no docked composer in a short window: the corner, never the top (over the heading and filters)
    const region = document.querySelector<HTMLElement>('[data-toast-region="top"]')!;
    expect(region.style.top).toBe('auto');
    expect(region.style.bottom).not.toBe('');
    expect(toastsVisibleFor(480)).toBe(1);
    expect(toastsVisibleFor(2160)).toBe(3);
  } finally { Object.defineProperty(window, 'innerHeight', { configurable: true, value: was }); act(() => { useToasts.setState({ items: [] }); }); }
});
