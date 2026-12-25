import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SHORTCUT_LEARNING, SHORTCUTS } from '#config';
import { usePrefs } from '../theme/prefs';
import { useToasts } from '../ui/Toast';
import { DropdownMenu } from '../ui';
import { useShortcutsGuide, openShortcutsGuide } from './guideStore';
import { hintShortcut, hintSwitch, muteShortcut, recordKeyUse, resetHintSession, resetShortcutHints } from './hints';
import { useLearn } from './learnStore';
import { EMPTY_LEARN } from './hintEngine';
import { loadNotes, notesAsText, sanitizeNotes, saveNote } from './notes';
import { matchesGuide, ShortcutsGuide } from './ShortcutsGuide';

beforeEach(() => {
  localStorage.clear();
  resetHintSession();
  useLearn.setState({ state: EMPTY_LEARN });
  useToasts.setState({ items: [] });
  useShortcutsGuide.setState({ open: false, focus: null });
  usePrefs.setState({ showShortcutHints: true, shortcutHintMode: 'normal' });
});

describe('shortcut hints (IDX-183)', () => {
  const t0 = new Date(2026, 9, 14, 10).getTime();
  const tips = () => useToasts.getState().items.map((i) => i.title);
  it('stays quiet for the first two clicks, tips on the third, and not again on the next ones', () => {
    expect(hintShortcut('mod+w', 'Close', t0)).toBe(false);
    expect(hintShortcut('mod+w', 'Close', t0 + 1_000_000)).toBe(false);
    expect(hintShortcut('mod+w', 'Close', t0 + 2_000_000)).toBe(true);
    for (let i = 3; i < 7; i++) expect(hintShortcut('mod+w', 'Close', t0 + 3_000_000 + i * 1_000_000)).toBe(false);
    expect(tips()).toEqual(['Tip: Close the focused tab, panel or window with ⌘W']);
    expect(useToasts.getState().items[0]?.placement).toBe('bottom');
  });
  it('IDX-1190: a shortcut is hinted at most once, even in Relentless, and the toast is one line', () => {
    usePrefs.setState({ shortcutHintMode: 'relentless' });
    recordKeyUse('close.focused', t0);
    recordKeyUse('close.focused', t0 + 1_000);
    const R = SHORTCUT_LEARNING.hints.modes.relentless;
    let shown = 0;
    for (let i = 1; i <= 9; i++) if (hintShortcut('mod+w', 'Close', t0 + i * R.cooldownMs)) shown++;
    expect(shown).toBe(1);
    const item = useToasts.getState().items.at(-1);
    expect(item?.durationMs).toBe(R.dismissMs);
    expect(item?.line).toBe(true);
    expect(item?.action).toBeUndefined();
    expect(item?.menu?.map((m) => m.label)).toEqual(["Don't remind me about this", 'Turn off all hints']);
    act(() => item?.menu?.[0]?.onClick());
    for (let i = 10; i <= 30; i++) expect(hintShortcut('mod+w', 'Close', t0 + i * R.cooldownMs)).toBe(false);
  });
  it('two keyboard uses mark it learned: no tip at all afterwards', () => {
    recordKeyUse('close.focused', t0);
    recordKeyUse('close.focused', t0 + 1_000);
    for (let i = 0; i < 4; i++) hintShortcut('mod+w', 'Close', t0 + 1_000_000 * (i + 1));
    expect(tips()).toEqual([]);
  });
  it('Don\'t show again mutes that shortcut and persists in storage; Turn off all hints flips the master toggle', () => {
    for (let i = 0; i < 3; i++) hintShortcut('mod+w', 'Close', t0 + i * 1_000);
    const item = useToasts.getState().items[0];
    act(() => item?.menu?.[0]?.onClick());
    expect(JSON.parse(localStorage.getItem(SHORTCUT_LEARNING.hints.stateKey) ?? '{}').muted).toEqual({ 'close.focused': true });
    useToasts.setState({ items: [] });
    for (let i = 0; i < 60; i++) hintShortcut('mod+w', 'Close', t0 + 1_000_000 * (i + 1));
    expect(tips()).toEqual([]);
    resetHintSession();
    for (let i = 0; i < 3; i++) hintShortcut('mod+n', 'New', t0 + 9e9 + i * 1_000);
    act(() => useToasts.getState().items[0]?.menu?.[1]?.onClick());
    expect(usePrefs.getState().showShortcutHints).toBe(false);
  });
  it('the Settings toggle turns it off; bare keys are never hinted', () => {
    usePrefs.setState({ showShortcutHints: false });
    for (let i = 0; i < 5; i++) hintShortcut('mod+k', 'Search', t0 + i * 1e7);
    usePrefs.setState({ showShortcutHints: true });
    for (let i = 0; i < 5; i++) { hintShortcut('esc', 'Close', 1); hintShortcut(undefined, 'x', 1); }
    expect(tips()).toEqual([]);
  });
  it('a menu item with a key shows it, counts its use, and tips on the third pick', async () => {
    let clock = t0;
    vi.spyOn(Date, 'now').mockImplementation(() => (clock += 1_000));
    render(<DropdownMenu label="m" entries={[{ kind: 'item', id: 'fork', label: 'Fork', keys: 'mod+shift+d', onSelect: () => {} }]}
      trigger={(p) => <button {...p}>open</button>} />);
    for (let i = 0; i < 3; i++) {
      await userEvent.click(screen.getByText('open'));
      const item = screen.getByRole('menuitem', { name: /Fork/ });
      expect(within(item).getByText('⌘⇧D')).toBeInTheDocument();
      await userEvent.click(item);
    }
    expect(tips()).toEqual(['Tip: Fork chat with ⌘⇧D']);
    vi.restoreAllMocks();
  });
  it('IDX-498: switching by mouse is counted: project tabs teach their ⌘digit, chats and far projects teach ⌘P', () => {
    for (let i = 0; i < 3; i++) hintSwitch('project', 2, t0 + i * 1_000);
    expect(tips()).toEqual(['Tip: Switch to project 1–9 with ⌘2']);
    useToasts.setState({ items: [] });
    for (let i = 0; i < 3; i++) hintSwitch('chat', undefined, t0 + 2e6 + i * 1_000);
    expect(tips()).toEqual([]);
    useToasts.setState({ items: [] });
    for (let i = 0; i < 3; i++) hintSwitch('project', 12, t0 + 4e6 + i * 1_000);
    expect(useLearn.getState().state.clicks['project.quickSwitch']).toBe(6);
  });
  it('IDX-498: a learned shortcut hints again after 5 more clicks, once per session, worded as a reminder; Don\'t remind me mutes it for good and Settings can undo it', () => {
    recordKeyUse('close.focused', t0);
    recordKeyUse('close.focused', t0 + 1_000);
    const day = 86_400_000;
    for (let i = 1; i <= 4; i++) hintShortcut('mod+w', 'Close', t0 + i * day);
    expect(tips()).toEqual([]);
    hintShortcut('mod+w', 'Close', t0 + 5 * day);
    expect(tips()).toEqual(['Still clicking? Close the focused tab, panel or window with ⌘W']);
    expect(useToasts.getState().items[0]?.menu?.[0]?.label).toBe("Don't remind me about this");
    useToasts.setState({ items: [] });
    for (let i = 6; i <= 40; i++) hintShortcut('mod+w', 'Close', t0 + i * day);
    expect(tips()).toEqual([]);
    resetHintSession();
    hintShortcut('mod+w', 'Close', t0 + 41 * day);
    expect(tips()).toEqual([]);
    useToasts.setState({ items: [] });
    act(() => muteShortcut('close.focused'));
    resetHintSession();
    for (let i = 42; i <= 200; i++) hintShortcut('mod+w', 'Close', t0 + i * day);
    expect(tips()).toEqual([]);
    act(() => muteShortcut('close.focused', false));
    expect(useLearn.getState().state.muted).toEqual({});
  });
  it('Reset shortcut hints starts counting again', () => {
    for (let i = 0; i < 3; i++) hintShortcut('mod+w', 'Close', t0 + i * 1_000);
    resetShortcutHints();
    expect(useLearn.getState().state.clicks).toEqual({});
  });
  it('the guide lists the clicked action under Learn these next, with a learned tick once used by keyboard', () => {
    for (let i = 0; i < 4; i++) hintShortcut('mod+n', 'New chat', t0 + i * 1e7);
    render(<ShortcutsGuide />);
    act(() => openShortcutsGuide());
    const next = screen.getByTestId('learn-next');
    expect(within(next).getByText(/New chat/)).toBeInTheDocument();
    expect(within(next).getByText(/clicked 4 times/)).toBeInTheDocument();
    act(() => { recordKeyUse('chat.new', t0 + 5e7); recordKeyUse('chat.new', t0 + 6e7); });
    expect(screen.queryByTestId('learn-next')?.querySelector('[data-learn="chat.new"]')).toBeNull();
    expect(within(document.querySelector('[data-shortcut="chat.new"]') as HTMLElement).getByTestId('learned')).toBeInTheDocument();
  });
});

describe('shortcut notes (IDX-167)', () => {
  it('persist by shortcut id, drop unknown ids, and copy as text', () => {
    saveNote('session.fork', ' too easy to hit ', 5);
    expect(loadNotes()['session.fork']).toEqual({ note: 'too easy to hit', at: 5 });
    expect(sanitizeNotes({ nope: { note: 'x', at: 1 }, 'palette': { note: '', at: 1 } })).toEqual({});
    expect(notesAsText(loadNotes())).toBe('Shortcut notes:\n- Fork chat [session.fork] ⌘⇧D: too easy to hit');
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
    const groups = within(dialog).getAllByRole('heading', { level: 3 }).map((h) => h.textContent ?? '').filter((t) => !t.startsWith(SHORTCUT_LEARNING.copy.startTitle));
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
  it('ticket 638: rows carry no "Mac" mark, and Feels wrong shows only on row hover or focus (still reachable by keyboard)', async () => {
    render(<ShortcutsGuide />);
    act(() => openShortcutsGuide());
    const dialog = await screen.findByRole('dialog');
    const rows = [...dialog.querySelectorAll<HTMLElement>('li[data-shortcut]')];
    expect(rows.some((r) => [...r.querySelectorAll('span')].some((s) => s.textContent === 'Mac'))).toBe(false);
    const btn = within(rows[0]!).getByRole('button', { name: 'Feels wrong' });
    expect(btn).toHaveAttribute('data-reveal'); // ticket 1339: the kit reveal (row hover or focus)
    expect(btn).not.toHaveAttribute('data-shown');
    expect(btn).not.toHaveAttribute('tabindex', '-1');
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
