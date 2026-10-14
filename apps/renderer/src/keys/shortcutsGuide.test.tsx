import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SHORTCUT_LEARNING, SHORTCUTS } from '#config';
import { usePrefs } from '../theme/prefs';
import { useToasts } from '../ui/Toast';
import { DropdownMenu } from '../ui';
import { useShortcutsGuide, openShortcutsGuide } from './guideStore';
import { dayKey, hintShortcut, shouldHint } from './hints';
import { loadNotes, notesAsText, sanitizeNotes, saveNote } from './notes';
import { matchesGuide, ShortcutsGuide } from './ShortcutsGuide';

beforeEach(() => {
  localStorage.clear();
  useToasts.setState({ items: [] });
  useShortcutsGuide.setState({ open: false, focus: null });
  usePrefs.setState({ showShortcutHints: true });
});

describe('shortcut hints (IDX-167)', () => {
  it('shows a key once per day per shortcut, and again the next day', () => {
    const t0 = new Date(2026, 9, 14, 10).getTime();
    expect(hintShortcut('mod+shift+d', 'Fork the chat', t0)).toBe(true);
    expect(hintShortcut('mod+shift+d', 'Fork the chat', t0 + 3_600_000)).toBe(false);
    expect(hintShortcut('mod+shift+e', 'Rename the chat', t0)).toBe(true);
    expect(hintShortcut('mod+shift+d', 'Fork the chat', t0 + 86_400_000)).toBe(true);
    expect(useToasts.getState().items.map((i) => i.title)).toEqual(['Shortcut: ⌘⇧D', 'Shortcut: ⌘⇧E', 'Shortcut: ⌘⇧D']);
  });
  it('the Settings toggle turns it off; bare keys are never hinted', () => {
    usePrefs.setState({ showShortcutHints: false });
    expect(hintShortcut('mod+k', 'Search', 1)).toBe(false);
    usePrefs.setState({ showShortcutHints: true });
    expect(hintShortcut('esc', 'Close', 1)).toBe(false);
    expect(hintShortcut(undefined, 'x', 1)).toBe(false);
    expect(useToasts.getState().items).toHaveLength(0);
    expect(shouldHint({}, 'mod+k', dayKey(1), true)).toBe(true);
  });
  it('a menu item with a key shows it and hints it once when picked', async () => {
    render(<DropdownMenu label="m" entries={[{ kind: 'item', id: 'fork', label: 'Fork', keys: 'mod+shift+d', onSelect: () => {} }]}
      trigger={(p) => <button {...p}>open</button>} />);
    await userEvent.click(screen.getByText('open'));
    const item = screen.getByRole('menuitem', { name: /Fork/ });
    expect(within(item).getByText('⌘⇧D')).toBeInTheDocument();
    await userEvent.click(item);
    expect(useToasts.getState().items.map((i) => i.description)).toEqual(['Fork']);
  });
});

describe('shortcut notes (IDX-167)', () => {
  it('persist by shortcut id, drop unknown ids, and copy as text', () => {
    saveNote('session.fork', ' too easy to hit ', 5);
    expect(loadNotes()['session.fork']).toEqual({ note: 'too easy to hit', at: 5 });
    expect(sanitizeNotes({ nope: { note: 'x', at: 1 }, 'palette': { note: '', at: 1 } })).toEqual({});
    expect(notesAsText(loadNotes())).toBe('Shortcut notes:\n- Fork the chat [session.fork] ⌘⇧D: too easy to hit');
    saveNote('session.fork', '');
    expect(loadNotes()).toEqual({});
    expect(localStorage.getItem(SHORTCUT_LEARNING.notesKey)).toBe('{}');
  });
});

describe('ShortcutsGuide', () => {
  it('lists every shortcut by group, searches, and puts the focused group first', async () => {
    render(<ShortcutsGuide />);
    act(() => openShortcutsGuide('browser'));
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    const groups = within(dialog).getAllByRole('heading', { level: 3 }).map((h) => h.textContent ?? '');
    expect(groups[0]).toMatch(/^Browser/);
    expect(dialog.querySelectorAll('li[data-shortcut]').length).toBe(SHORTCUTS.length);
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Search shortcuts' }), 'fork');
    expect([...dialog.querySelectorAll('li[data-shortcut]')].map((l) => l.getAttribute('data-shortcut'))).toEqual(['session.fork']);
    await userEvent.clear(within(dialog).getByRole('textbox', { name: 'Search shortcuts' }));
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Search shortcuts' }), 'cmd shift d');
    expect(dialog.querySelector('li[data-shortcut="session.fork"]')).not.toBeNull();
  });
  it('Feels wrong saves a note that survives a remount; Copy my notes puts it on the clipboard', async () => {
    const write = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
    const first = render(<ShortcutsGuide />);
    act(() => openShortcutsGuide());
    let row = (await screen.findByRole('dialog')).querySelector('li[data-shortcut="session.fork"]') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'Feels wrong' }));
    await userEvent.type(within(row).getByRole('textbox'), 'collides with muscle memory{Enter}');
    expect(within(row).getByTestId('note')).toHaveTextContent('collides with muscle memory');
    first.unmount();
    render(<ShortcutsGuide />);
    row = (await screen.findByRole('dialog')).querySelector('li[data-shortcut="session.fork"]') as HTMLElement;
    expect(within(row).getByTestId('note')).toHaveTextContent('collides with muscle memory');
    await userEvent.click(screen.getByRole('button', { name: SHORTCUT_LEARNING.copy.copyNotes }));
    expect(write).toHaveBeenCalledWith(expect.stringContaining('[session.fork] ⌘⇧D: collides with muscle memory'));
  });
  it('a key shared with another surface offers Report conflict, which opens a pre-filled note', async () => {
    render(<ShortcutsGuide />);
    act(() => openShortcutsGuide());
    const row = (await screen.findByRole('dialog')).querySelector('li[data-shortcut="transcript.find"]') as HTMLElement;
    expect(within(row).getByTestId('collision')).toHaveTextContent('Find in page');
    await userEvent.click(within(row).getByRole('button', { name: 'Report conflict' }));
    expect((within(row).getByRole('textbox') as HTMLInputElement).value).toMatch(/^Conflict with Find in page/);
  });
  it('matchesGuide reads labels, groups and glyphs', () => {
    const fork = SHORTCUTS.find((s) => s.id === 'session.fork')!;
    expect(matchesGuide(fork, '⌘⇧d')).toBe(true);
    expect(matchesGuide(fork, 'chat fork')).toBe(true);
    expect(matchesGuide(fork, 'terminal')).toBe(false);
  });
});
