import { FILE_ERRORS, FILE_OPEN } from '#config';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatLinksProvider, FileLink } from '../chat/ChatLinks';
import { FileView } from '../details/FileView';
import { detailsMemory, resetDetailsMemoryForTests } from '../details/detailsMemory';
import { DetailsView } from '../details/DetailsView';
import { openTerminalFile, TerminalFileLinkHost } from '../links/TerminalLinks';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { usePrefs, DEFAULT_PREFS } from '../theme/prefs';
import { fileMenu, openFile, pathWithLine, splitTarget, useFileLine, wayFor, type FileOpenDeps } from './openFile';

// The markdown renderer is a lazy chunk: load it first so a cold import never races findBy's timeout.
const { preloadMarkdown } = await import('../chat/LazyMarkdown');
await preloadMarkdown();

const ROOT = '/Users/r/fit';
const state = (extra: Record<string, unknown> = {}) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'fit', kind: 'repo', path: ROOT }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', providerSessionId: 'prov' }) },
  messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi')] })] },
  rightPanel: { open: false, tab: 'files' as const },
  ...extra,
});
const actionsStub = () => ({ openPanel: vi.fn(), openFileInPanel: vi.fn(), openUrlInPanel: vi.fn() });
const deps = (over: Partial<FileOpenDeps> = {}): FileOpenDeps => ({ actions: actionsStub(), chat: 's1', projectId: 'p1', root: ROOT, ...over });

beforeEach(() => {
  resetDetailsMemoryForTests();
  // IDX-1183 UX-38: the default home of a file is Files; the older cases in this file are about Details, so they pin it (the default has its own case below).
  act(() => { usePrefs.getState().update({ ...DEFAULT_PREFS, openPins: { file: 'details' } }); useFileLine.setState({ at: null }); });
});

describe('IDX-1183 UX-38: a file from an answer opens in Files', () => {
  it('with no pin, a click on a project file selects it in the Files tab at its line (not Details, not the system app)', () => {
    act(() => { usePrefs.getState().update({ ...DEFAULT_PREFS }); });
    const d = deps();
    expect(openFile(d, { abs: `${ROOT}/src/cart.ts`, line: 7 })).toBe('idx');
    expect(d.actions.openFileInPanel).toHaveBeenCalledWith('p1', 'src/cart.ts', 7);
    expect(d.actions.openPanel).not.toHaveBeenCalledWith('details');
    expect(pm().openInEditor).not.toHaveBeenCalled();
  });
});

describe('ticket 365: the file-open model (one function, every surface)', () => {
  it('splits path:line:col; a path without a suffix is left alone', () => {
    expect(splitTarget('/a/b.ts:12:5')).toEqual({ abs: '/a/b.ts', line: 12, col: 5 });
    expect(splitTarget('/a/b.ts:12')).toEqual({ abs: '/a/b.ts', line: 12 });
    expect(splitTarget('/a/b.ts')).toEqual({ abs: '/a/b.ts' });
    expect(splitTarget('/a/b:c.ts')).toEqual({ abs: '/a/b:c.ts' });
    expect(pathWithLine({ abs: '/a/b.ts', line: 12, col: 5 })).toBe('/a/b.ts:12:5');
  });
  it('the way table: the setting decides a click, ⌘ flips it', () => {
    expect([wayFor('idx', false), wayFor('idx', true), wayFor('editor', false), wayFor('editor', true)]).toEqual(['idx', 'editor', 'editor', 'idx']);
  });
  it('a click opens the file in the chat\'s Details, at the line, and a key press (not a click) takes focus', () => {
    const d = deps();
    expect(openFile(d, { abs: `${ROOT}/src/a.ts`, line: 12 })).toBe('idx');
    expect(d.actions.openPanel).toHaveBeenCalledWith('details');
    expect(detailsMemory.get('s1').active).toEqual({ kind: 'file', id: `${ROOT}/src/a.ts` });
    expect(useFileLine.getState().at).toMatchObject({ abs: `${ROOT}/src/a.ts`, line: 12 });
    expect(pm().openInEditor).not.toHaveBeenCalled();
  });
  it('a second click on the same file does not close it', () => {
    const d = deps();
    openFile(d, { abs: `${ROOT}/a.md` });
    openFile(d, { abs: `${ROOT}/a.md` });
    expect(detailsMemory.get('s1').active).toEqual({ kind: 'file', id: `${ROOT}/a.md` });
  });
  it('⌘-click opens the chosen editor (and not Details); with "editor" as the setting the two swap', () => {
    const d = deps();
    expect(openFile(d, { abs: `${ROOT}/a.md` }, { other: true })).toBe('editor');
    expect(pm().openInEditor).toHaveBeenCalledWith(`${ROOT}/a.md`, expect.anything());
    expect(detailsMemory.get('s1').active).toBeNull();
    usePrefs.getState().update({ fileOpen: 'editor' });
    expect(openFile(d, { abs: `${ROOT}/b.md` })).toBe('editor');
    expect(openFile(d, { abs: `${ROOT}/c.md` }, { other: true })).toBe('idx');
    expect(detailsMemory.get('s1').active).toEqual({ kind: 'file', id: `${ROOT}/c.md` });
  });
  it('an editor that cannot open the file (it is gone) falls back to the calm state in the app, never an error', async () => {
    vi.mocked(pm().openInEditor).mockResolvedValueOnce(false);
    const d = deps();
    openFile(d, { abs: `${ROOT}/gone.md` }, { other: true });
    await waitFor(() => expect(detailsMemory.get('s1').active).toEqual({ kind: 'file', id: `${ROOT}/gone.md` }));
  });
  it('with no chat: the Files panel for a project file (at the line), the Browser panel for HTML and files outside', () => {
    const d = deps({ chat: null });
    openFile(d, { abs: `${ROOT}/src/a.ts`, line: 9 });
    expect(d.actions.openFileInPanel).toHaveBeenCalledWith('p1', 'src/a.ts', 9);
    openFile(d, { abs: `${ROOT}/page.html` });
    openFile(d, { abs: '/tmp/x.md' });
    expect(d.actions.openUrlInPanel).toHaveBeenCalledTimes(2);
  });
  describe('ticket 510: HTML and files outside the project open in the Browser panel, with or without a chat', () => {
    const cases: [string, string, 'details' | 'files' | 'browser'][] = [
      ['HTML inside the project', `${ROOT}/out/report.html`, 'browser'],
      ['HTML outside the project', '/Users/r/Library/Caches/lab-cache/videx/research/coverage.html', 'browser'],
      ['non-HTML outside the project', '/Users/r/elsewhere/notes.json', 'browser'],
      ['text outside the project', '/Users/r/elsewhere/log.txt', 'browser'],
      ['non-HTML inside the project', `${ROOT}/src/a.ts`, 'files'],
    ];
    it.each(cases)('with a chat: %s', (_n, abs, where) => {
      const d = deps();
      openFile(d, { abs });
      if (where === 'browser') {
        expect(d.actions.openUrlInPanel).toHaveBeenCalledTimes(1);
        expect(d.actions.openUrlInPanel).toHaveBeenCalledWith('p1', `file://${abs}`, expect.toBeOneOf([null, expect.any(String)]));
        expect(d.actions.openPanel).not.toHaveBeenCalled();
        expect(detailsMemory.get('s1').active).toBeNull();
      } else {
        expect(d.actions.openPanel).toHaveBeenCalledWith('details');
        expect(detailsMemory.get('s1').active).toEqual({ kind: 'file', id: abs });
        expect(d.actions.openUrlInPanel).not.toHaveBeenCalled();
      }
    });
    it('IDX-917: a markdown note outside the project opens in Details as a page (with no chat it still goes to the Browser panel)', () => {
      const abs = '/Users/r/Library/Caches/lab-cache/idx/research/note.md';
      const d = deps();
      openFile(d, { abs });
      expect(detailsMemory.get('s1').active).toEqual({ kind: 'file', id: abs });
      expect(d.actions.openUrlInPanel).not.toHaveBeenCalled();
      const bare = deps({ chat: null });
      openFile(bare, { abs });
      expect(bare.actions.openUrlInPanel).toHaveBeenCalledWith('p1', `file://${abs}`, expect.toBeOneOf([null, expect.any(String)]));
    });
    it('a picture outside the project still opens in Details (it previews there from anywhere)', () => {
      const d = deps();
      openFile(d, { abs: '/Users/r/shots/a.png' });
      expect(detailsMemory.get('s1').active).toEqual({ kind: 'file', id: '/Users/r/shots/a.png' });
      expect(d.actions.openUrlInPanel).not.toHaveBeenCalled();
    });
    it.each(cases)('with no chat: %s', (_n, abs, where) => {
      const d = deps({ chat: null });
      openFile(d, { abs });
      if (where === 'browser') expect(d.actions.openUrlInPanel).toHaveBeenCalledWith('p1', `file://${abs}`, expect.toBeOneOf([null, expect.any(String)]));
      else expect(d.actions.openFileInPanel).toHaveBeenCalledWith('p1', 'src/a.ts', undefined);
    });
    it('the right-click "Open in the app" row and ⌘-click keep their ways (app row -> Browser panel for HTML, ⌘-click -> editor)', () => {
      const d = deps();
      const abs = '/Users/r/out/coverage.html';
      const row = fileMenu(d, { abs }).find((e) => e.kind === 'item' && e.id === 'file-open-idx');
      if (!row || row.kind !== 'item') throw new Error('no app row');
      row.onSelect();
      expect(d.actions.openUrlInPanel).toHaveBeenCalledWith('p1', `file://${abs}`, expect.toBeOneOf([null, expect.any(String)]));
      openFile(d, { abs }, { other: true });
      expect(pm().openInEditor).toHaveBeenCalledWith(abs, expect.anything());
      expect(d.actions.openUrlInPanel).toHaveBeenCalledTimes(1);
    });
    it('IDX-917: Details reads an outside markdown note through the desktop and shows it rendered, with a Raw tab', async () => {
      const abs = '/Users/r/elsewhere/notes.md';
      vi.mocked(pm().readMarkdown).mockResolvedValueOnce({ kind: 'text', text: '# Findings\n\n| a | b |\n|---|---|\n| 1 | 2 |\n' });
      const { user } = renderWithIdx(<ChatLinksProvider projectId="p1" root={ROOT}><FileView path={abs} root={ROOT} timeline={[]} /></ChatLinksProvider>, { state: state(), client: createFakeHost({}) });
      expect(await screen.findByRole('heading', { name: 'Findings' })).toBeInTheDocument();
      expect(screen.getByRole('table')).toBeInTheDocument();
      expect(pm().readMarkdown).toHaveBeenCalledWith(abs);
      expect(screen.getByTestId('file-path')).toHaveTextContent('notes.md'); // ticket 1338: the path line (full path in its tooltip)
      await user.click(screen.getByRole('tab', { name: 'Raw' }));
      await waitFor(() => expect(screen.getByTestId('file-view').textContent).toContain('# Findings'));
    });
    it('Details of an outside file leads with Open in Browser tab, which opens the file there', async () => {
      const abs = '/Users/r/elsewhere/notes.md';
      const { user } = renderWithIdx(<ChatLinksProvider projectId="p1" root={ROOT}><FileView path={abs} root={ROOT} timeline={[]} /></ChatLinksProvider>, { state: state(), client: createFakeHost({}) });
      await screen.findByText(/outside the project/i);
      await user.click(screen.getByRole('button', { name: /Open in Browser tab/ }));
      expect(pm().browser.newTab).toHaveBeenCalledWith('p1', `file://${abs}`);
    });
  });
  describe('IDX-523: a pinned place', () => {
    it('with the file pinned to Files, a project file opens in the Files tab even with a chat, and never in Details', () => {
      act(() => usePrefs.getState().update({ openPins: { file: 'files' } }));
      const d = deps();
      openFile(d, { abs: `${ROOT}/src/a.ts`, line: 4 });
      expect(d.actions.openFileInPanel).toHaveBeenCalledWith('p1', 'src/a.ts', 4);
      expect(d.actions.openPanel).not.toHaveBeenCalled();
    });
    it('a pin never moves a web page, or a file the Files tab cannot read', () => {
      act(() => usePrefs.getState().update({ openPins: { file: 'files' } }));
      const d = deps();
      openFile(d, { abs: `${ROOT}/out/page.html` });
      expect(d.actions.openUrlInPanel).toHaveBeenCalledTimes(1);
      openFile(d, { abs: '/Users/r/shots/a.png' }); // outside the project: Details shows it
      expect(detailsMemory.get('s1').active).toEqual({ kind: 'file', id: '/Users/r/shots/a.png' });
      expect(d.actions.openFileInPanel).not.toHaveBeenCalled();
    });
    it('a stored pin the table does not allow reads as no pin', () => {
      act(() => usePrefs.getState().update({ openPins: { file: 'terminal', page: 'files' } as never }));
      const d = deps();
      openFile(d, { abs: `${ROOT}/a.ts` });
      expect(d.actions.openFileInPanel).toHaveBeenCalledWith('p1', 'a.ts', undefined); // the home tab (Files)
    });
  });
  it('the menu is the same everywhere: app, editor, Reveal, Copy path, and Copy path:line only with a line', () => {
    const ids = (e: ReturnType<typeof fileMenu>) => e.filter((x) => x.kind === 'item').map((x) => x.kind === 'item' ? x.label : '');
    expect(ids(fileMenu(deps(), { abs: `${ROOT}/a.ts` }))).toEqual([FILE_OPEN.copy.openIn, 'Open with default app', FILE_OPEN.copy.revealInFiles, 'Reveal in Finder', 'Copy path']); // IDX-1247: no editor until one is chosen
    expect(ids(fileMenu(deps(), { abs: `${ROOT}/a.ts`, line: 3 }))).toContain('Copy path:line');
    usePrefs.getState().update({ fileOpen: 'editor' });
    expect(ids(fileMenu(deps(), { abs: `${ROOT}/a.ts` }))[0]).toMatch(/^Open (in|with) (?!IDX)/);
  });
  it('Copy path:line copies the path with its line', async () => {
    userEvent.setup();
    const e = fileMenu(deps(), { abs: `${ROOT}/a.ts`, line: 3, col: 2 }).find((x) => x.kind === 'item' && x.id === 'file-copy-path-line');
    if (e?.kind !== 'item') throw new Error('no row');
    e.onSelect();
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe(`${ROOT}/a.ts:3:2`));
  });
});

describe('ticket 365: the surfaces use it', () => {
  it('a chat path with :line:col links to the file at that line (Details), ⌘-click goes to the editor, right-click shows the menu', async () => {
    const client = createFakeHost({ 'files.tree': () => [{ name: 'a.ts', path: 'src/a.ts', kind: 'file' }] });
    const { user } = renderWithIdx(<ChatLinksProvider projectId="p1" root={ROOT}><p><FileLink path="src/a.ts:12:5">src/a.ts:12:5</FileLink></p></ChatLinksProvider>, { state: state(), client });
    const link = await screen.findByRole('link', { name: 'src/a.ts:12:5' });
    expect(link).toHaveAttribute('aria-description', `${ROOT}/src/a.ts`);
    await user.click(link);
    expect(detailsMemory.get('s1').active).toEqual({ kind: 'file', id: `${ROOT}/src/a.ts` });
    expect(useFileLine.getState().at).toMatchObject({ line: 12 });
    await user.keyboard('{Meta>}');
    await user.click(link);
    await user.keyboard('{/Meta}');
    expect(pm().openInEditor).toHaveBeenCalledWith(`${ROOT}/src/a.ts`, expect.anything());
    fireEvent.contextMenu(link);
    // IDX-1331: a link's menu uses the same four names everywhere.
    for (const n of [/^Open in IDX$/, /^Open outside$/, /^Copy path$/, /^Reveal in Finder$/]) expect((await screen.findAllByRole('menuitem', { name: n })).length).toBeGreaterThan(0);
  });
  it('a terminal path: click opens Details of the chat in front at the line; ⌘-click the editor', () => {
    const ctx = { id: 't1', projectId: 'p1', cwd: ROOT };
    const { store } = renderWithIdx(<TerminalFileLinkHost />, { state: state() });
    openTerminalFile(ctx, `${ROOT}/src/a.ts`, 7, 2);
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'details' });
    expect(detailsMemory.get('s1').active).toEqual({ kind: 'file', id: `${ROOT}/src/a.ts` });
    expect(useFileLine.getState().at).toMatchObject({ line: 7 });
    openTerminalFile(ctx, `${ROOT}/src/b.ts`, 1, 1, true);
    expect(pm().openInEditor).toHaveBeenCalledWith(`${ROOT}/src/b.ts`, expect.anything());
  });
  it('Details: a file that is gone is a calm line with Locate and Copy path, not an error', async () => {
    detailsMemory.open('s1', { kind: 'file', id: `${ROOT}/gone.md` });
    const client = createFakeHost({ 'files.read': () => { throw Object.assign(new Error('Invalid params'), { data: { fileError: 'not-found' } }); } });
    const { user } = renderWithIdx(<DetailsView projectId="p1" />, { state: state({ rightPanel: { open: true, tab: 'details' as const } }), client });
    expect(await screen.findByText(FILE_ERRORS.copy['not-found'])).toBeInTheDocument();
    expect(screen.getByRole('button', { name: FILE_ERRORS.retry })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: FILE_ERRORS.revealNearest }));
    expect(pm().revealInFinder).toHaveBeenCalledWith(`${ROOT}/gone.md`);
    expect(screen.getAllByRole('button', { name: FILE_OPEN.copy.copyPath }).length).toBeGreaterThan(0);
  });
  it('Details: a file opened at a line shows the code with that line marked; the panel fills its height (fit to the panel)', async () => {
    const client = createFakeHost({ 'files.read': () => ({ kind: 'text', text: Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n') }) });
    useFileLine.getState().set(`${ROOT}/docs/a.md`, 12);
    const { container } = renderWithIdx(<FileView path={`${ROOT}/docs/a.md`} root={ROOT} timeline={[]} />, { state: state(), client });
    const v = await screen.findByTestId('file-view');
    await waitFor(() => expect(v).toHaveAttribute('data-mode', 'source'));
    expect(v.className).toContain('min-h-full');
    expect(within(container).getByRole('tab', { name: 'Raw' })).toBeInTheDocument();
  });
});

describe('ticket 365: Settings > Clicking a file opens', () => {
  it('IDX is the default; the choice is stored, swaps what a click does, and the sentence says so; junk is sanitised', async () => {
    const { FileRows } = await import('../settings/LinkSettings');
    const { sanitizePrefs } = await import('../theme/prefs');
    expect(usePrefs.getState().fileOpen).toBe('idx');
    const { user } = renderWithIdx(<FileRows />);
    await user.click(within(document.querySelector('[data-setting-key="fileOpen"]') as HTMLElement).getByRole('button', { name: /Clicking a file opens/ }));
    expect(await screen.findAllByRole('menuitemcheckbox')).toHaveLength(2);
    await user.keyboard('{Escape}');
    await user.click(within(document.querySelector('[data-setting-key="fileOpen"]') as HTMLElement).getByRole('button', { name: 'More' }));
    expect(screen.getByText(/A click opens a file in Details/)).toBeInTheDocument();
    await user.click(within(document.querySelector('[data-setting-key="fileOpen"]') as HTMLElement).getByRole('button', { name: /Clicking a file opens/ }));
    await user.click((await screen.findAllByRole('menuitemcheckbox'))[1]!);
    expect(usePrefs.getState().fileOpen).toBe('editor');
    expect(screen.getByText(/A click opens a file in .*⌘-click opens it in Details/)).toBeInTheDocument();
    expect(sanitizePrefs({ fileOpen: 'evil' }).fileOpen).toBe('idx');
    expect(sanitizePrefs({ fileOpen: 'editor' }).fileOpen).toBe('editor');
  });
});

describe('IDX-1247: nothing opens in an editor unless the person asked', () => {
  it('a plain click opens in IDX even with Cursor installed; "Open in editor" with no editor chosen uses the system default app', async () => {
    const { useInstalledEditors } = await import('../lib/editor');
    act(() => { useInstalledEditors.setState({ list: ['cursor', 'vscode'], loading: false }); usePrefs.getState().update({ ...DEFAULT_PREFS }); });
    expect(DEFAULT_PREFS.fileOpen).toBe('idx');
    expect(DEFAULT_PREFS.editor).toBeNull();
    expect(openFile(deps(), { abs: `${ROOT}/a.ts` })).toBe('idx');
    expect(pm().openInEditor).not.toHaveBeenCalled();
    openFile(deps(), { abs: `${ROOT}/a.ts` }, { way: 'editor' });
    expect(pm().openInEditor).toHaveBeenCalledWith(`${ROOT}/a.ts`, 'default');
    expect(pm().openInEditor).not.toHaveBeenCalledWith(expect.anything(), 'cursor');
  });
});
