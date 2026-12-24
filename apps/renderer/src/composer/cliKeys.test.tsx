import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DRAFT_EDIT, DRAFT_STASH, SHORTCUTS, shortcutCollisions } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { resetRestoreMemoryForTests } from '../store/restoreMemory';
import { useInstalledEditors } from '../lib/editor';
import { usePrefs } from '../theme/prefs';
import { useToasts } from '../ui/Toast';
import { Composer } from './Composer';
import { useShellSettings } from './shellMode';
import { stashPop, stashed, useStash } from './stash';
import { MODEL_WORD } from '../test/modelTray';

const state = (extra = {}) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', path: '/work/my-app', kind: 'repo' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) },
  messages: { s1: [makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('earlier')] })] },
  ...extra,
});
const box = () => screen.getByRole('textbox', { name: 'Message' });
const form = () => screen.getByRole('form', { name: 'Composer' });
const toastTitles = () => useToasts.getState().items.map((i) => i.title);
const ctrl = (k: string) => `{Control>}${k}{/Control}`;

beforeEach(() => {
  resetRestoreMemoryForTests();
  useStash.setState({ byKey: {} });
  useShellSettings.setState({ enabled: true, explained: true, loaded: true });
});

describe('ticket 358: the keys are in the shortcut table without a clash', () => {
  it('Ctrl+S, Ctrl+G and Option+P are listed for the box and collide with nothing', () => {
    for (const [id, keys] of [['composer.stash', ['ctrl+s']], ['composer.editor', ['ctrl+g']], ['composer.model', ['alt+p']]] as const) {
      expect(SHORTCUTS.find((s) => s.id === id)?.keys).toEqual(keys);
      expect(shortcutCollisions(id)).toEqual([]);
    }
    // Ctrl+L (the CLI's redraw) is deliberately absent: a window needs no redraw, and the box is focused with the existing key.
    expect(SHORTCUTS.some((s) => (s.keys as readonly string[]).includes('ctrl+l'))).toBe(false);
  });
});

describe('ticket 358: Ctrl+S stash', () => {
  it('stashes the draft and clears the box; on an empty box it brings the text back', async () => {
    const { user } = renderWithIdx(<Composer />, { state: state() });
    await user.type(box(), 'half a thought');
    await user.keyboard(ctrl('s'));
    expect(box()).toHaveValue('');
    expect(screen.getByTestId('stash-note')).toHaveTextContent('Stashed draft');
    expect(screen.getByTestId('stash-note')).toHaveTextContent('half a thought');
    await user.type(box(), 'something urgent');
    await user.keyboard(ctrl('s')); // stashes this one too
    expect(screen.getByTestId('stash-note')).toHaveTextContent(DRAFT_STASH.copy.count(2));
    await user.keyboard(ctrl('s')); // empty box: the newest comes back
    expect(box()).toHaveValue('something urgent');
    await user.keyboard(ctrl('s'));
    await user.keyboard(ctrl('s'));
    expect(box()).toHaveValue('something urgent');
    await user.clear(box());
    await user.keyboard(ctrl('s'));
    expect(box()).toHaveValue('half a thought');
    expect(screen.queryByTestId('stash-note')).toBeNull();
  });
  it('keeps shell mode: a stashed command comes back in shell mode', async () => {
    const { user } = renderWithIdx(<Composer />, { state: state() });
    await user.type(box(), '!git status');
    expect(form()).toHaveAttribute('data-mode', 'shell');
    await user.keyboard(ctrl('s'));
    expect(form()).not.toHaveAttribute('data-mode');
    expect(box()).toHaveValue('');
    await user.keyboard(ctrl('s'));
    expect(form()).toHaveAttribute('data-mode', 'shell');
    expect(box()).toHaveValue('git status');
  });
  it('keeps attachments with the text', async () => {
    const { user, container } = renderWithIdx(<Composer />, { state: state() });
    await user.click(box());
    await user.paste('a long pasted line of text\n'.repeat(20));
    expect(container.querySelector('ul[aria-label=Attachments] li')).not.toBeNull();
    await user.keyboard(ctrl('s'));
    expect(container.querySelector('ul[aria-label=Attachments] li')).toBeNull();
    await user.keyboard(ctrl('s'));
    expect(container.querySelector('ul[aria-label=Attachments] li')).not.toBeNull();
  });
  it('Bring back swaps with what is in the box (nothing is lost); Drop forgets the newest', async () => {
    const { user } = renderWithIdx(<Composer />, { state: state() });
    await user.type(box(), 'old');
    await user.keyboard(ctrl('s'));
    await user.type(box(), 'new');
    await user.click(screen.getByRole('button', { name: DRAFT_STASH.copy.restore }));
    expect(box()).toHaveValue('old');
    expect(stashed('s1').map((d) => d.text)).toEqual(['new']);
    await user.click(screen.getByRole('button', { name: DRAFT_STASH.copy.drop }));
    expect(stashed('s1')).toEqual([]);
    expect(screen.queryByTestId('stash-note')).toBeNull();
  });
  it('is per chat, capped, and survives a reload of the window (local storage)', async () => {
    const { user, unmount } = renderWithIdx(<Composer />, { state: state() });
    for (let i = 1; i <= DRAFT_STASH.maxPerChat + 2; i++) { await user.type(box(), `draft ${i}`); await user.keyboard(ctrl('s')); }
    expect(stashed('s1')).toHaveLength(DRAFT_STASH.maxPerChat);
    expect(stashed('s1')[0]!.text).toBe('draft 3');
    unmount();
    useStash.setState({ byKey: {} }); // a new window knows only local storage
    expect(stashed('s1').at(-1)?.text).toBe(`draft ${DRAFT_STASH.maxPerChat + 2}`);
    expect(stashPop('s1')?.text).toBe(`draft ${DRAFT_STASH.maxPerChat + 2}`);
    expect(stashed('s2')).toEqual([]);
  });
  it('an empty box with nothing stashed: Ctrl+S does nothing', async () => {
    const { user } = renderWithIdx(<Composer />, { state: state() });
    await user.click(box());
    await user.keyboard(ctrl('s'));
    expect(box()).toHaveValue('');
    expect(screen.queryByTestId('stash-note')).toBeNull();
  });
});

describe('ticket 358: Ctrl+G edit in the editor', () => {
  const host = (reads: Array<{ text: string; mtimeMs: number } | null>) => {
    let n = 0;
    return createFakeHost({
      'draft.editCreate': () => ({ id: 'e1', path: '/data/draft-edit/e1.md', mtimeMs: 100 }),
      'draft.editRead': () => reads[Math.min(n++, reads.length - 1)] ?? null,
    });
  };

  // FS-13: a draft over DRAFT_EDIT.maxChars is said before trying (the host would refuse it with the schema's own words).
  it('a draft over the limit says so before trying; nothing is written and the text stays', async () => {
    const client = host([null]);
    const { user } = renderWithIdx(<Composer />, { client, state: state() });
    const big = 'x'.repeat(DRAFT_EDIT.maxChars + 1);
    fireEvent.change(box(), { target: { value: big } });
    await user.click(box());
    await user.keyboard(ctrl('g'));
    await waitFor(() => expect((useToasts.getState() as unknown as { items: { description?: string }[] }).items.map((t) => t.description)).toContain(DRAFT_EDIT.copy.tooLong(DRAFT_EDIT.maxChars + 1, DRAFT_EDIT.maxChars)));
    expect(client.calls.some((c) => c.method === 'draft.editCreate')).toBe(false);
    expect(box()).toHaveValue(big);
  });

  it('writes the draft to a file, opens it in the editor chosen in Settings, and shows where it is', async () => {
    act(() => { usePrefs.getState().update({ editor: 'zed' }); useInstalledEditors.setState({ list: ['zed', 'cursor'], loading: false }); });
    try {
      const client = host([{ text: 'draft text', mtimeMs: 100 }]);
      const { user } = renderWithIdx(<Composer />, { client, state: state() });
      await user.type(box(), 'draft text');
      await user.keyboard(ctrl('g'));
      await waitFor(() => expect(pm().openInEditor).toHaveBeenCalledWith('/data/draft-edit/e1.md', 'zed'));
      expect(client.calls.find((c) => c.method === 'draft.editCreate')?.params).toEqual({ text: 'draft text' });
      expect(screen.getByTestId('editing-note')).toHaveTextContent(DRAFT_EDIT.copy.banner('Zed'));
    } finally { act(() => { usePrefs.getState().update({ editor: null }); useInstalledEditors.setState({ list: null, loading: false }); }); }
  });
  it('takes the text back when the file is saved, and ends with Done (the file is removed)', async () => {
    const client = host([{ text: 'draft text', mtimeMs: 100 }, { text: 'draft text', mtimeMs: 100 }, { text: 'rewritten in the editor\n', mtimeMs: 250 }]);
    const { user } = renderWithIdx(<Composer />, { client, state: state() });
    await user.type(box(), 'draft text');
    await user.keyboard(ctrl('g'));
    await screen.findByTestId('editing-note');
    expect(box()).toHaveValue('draft text');
    await waitFor(() => expect(box()).toHaveValue('rewritten in the editor'), { timeout: 5000 });
    await user.click(screen.getByRole('button', { name: DRAFT_EDIT.copy.done }));
    expect(screen.queryByTestId('editing-note')).toBeNull();
    expect(client.calls.find((c) => c.method === 'draft.editDiscard')?.params).toEqual({ id: 'e1' });
    expect(box()).toHaveValue('rewritten in the editor');
  }, 10000);
  it('Enter while the editor holds the draft takes its text back first and sends nothing', async () => {
    const client = host([{ text: 'final words\n', mtimeMs: 300 }]);
    const { user } = renderWithIdx(<Composer />, { client, state: state() });
    await user.type(box(), 'x');
    await user.keyboard(ctrl('g'));
    await screen.findByTestId('editing-note');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(box()).toHaveValue('final words'));
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
    expect(screen.queryByTestId('editing-note')).toBeNull();
  });
  it('an editor that cannot open says so, ends the edit and removes the file; the text stays', async () => {
    vi.mocked(pm().openInEditor).mockResolvedValueOnce(false);
    const client = host([{ text: 'keep me', mtimeMs: 100 }]);
    const { user } = renderWithIdx(<Composer />, { client, state: state() });
    await user.type(box(), 'keep me');
    await user.keyboard(ctrl('g'));
    await waitFor(() => expect(toastTitles()).toContain(DRAFT_EDIT.copy.couldNotOpen));
    await waitFor(() => expect(screen.queryByTestId('editing-note')).toBeNull());
    expect(client.calls.some((c) => c.method === 'draft.editDiscard')).toBe(true);
    expect(box()).toHaveValue('keep me');
  });
  it('a file that went missing ends the edit quietly', async () => {
    const client = host([null]);
    const { user } = renderWithIdx(<Composer />, { client, state: state() });
    await user.type(box(), 'x');
    await user.keyboard(ctrl('g'));
    await waitFor(() => expect(toastTitles()).toContain(DRAFT_EDIT.copy.fileGone), { timeout: 5000 });
    expect(screen.queryByTestId('editing-note')).toBeNull();
  }, 10000);
});

describe('ticket 358: Option+P opens the model list', () => {
  it('Option+P opens the same menu the model chip does', async () => {
    const { user } = renderWithIdx(<Composer />, { state: state() });
    await user.click(box());
    const chip = screen.getByRole('button', { name: MODEL_WORD });
    expect(chip).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{Alt>}p{/Alt}');
    expect(chip).toHaveAttribute('aria-expanded', 'true');
    expect(box()).toHaveValue(''); // no π typed
  });
});
