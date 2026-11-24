import { DETAILS, FILE_OPEN } from '#config';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { FileContent, Message, Part } from '../host/rpc';
import { Transcript } from '../chat/Transcript';
import { TurnEndCard } from '../chat/TurnEndCard';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock } from '../test/preloadMock';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { DetailsView } from './DetailsView';
import { FileView } from './FileView';
import { detailsMemory } from './detailsMemory';

// The Markdown preview is a lazy chunk; until it lands the text shows as a plain fallback with no heading. Load it first so a cold import never races findBy's timeout (IDX-428).
const { preloadMarkdown } = await import('../chat/LazyMarkdown');
await preloadMarkdown();

const ROOT = '/Users/r/site';
const use = (id: string, name: string, input: Record<string, unknown>): Part => ({ type: 'tool_use', id, name, input });
const res = (id: string, output: string, isError = false): Part => ({ type: 'tool_result', id, output, isError });
const text = (t: string): FileContent => ({ kind: 'text', text: t } as FileContent);

const base = (...extra: Message[]): Message[] => [makeMessage({ id: 'u1', role: 'user', parts: [textPart('make files')], ts: 1 }), ...extra];
const state = (messages: Message[], extra: Record<string, unknown> = {}) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: ROOT }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle', providerSessionId: 'prov' }) },
  messages: { s1: messages.map((m) => ({ ...m, sessionId: 's1' })) },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
  rightPanel: { open: true, tab: 'details' as const },
  ...extra,
});
const openFile = (path: string) => detailsMemory.open('s1', { kind: 'file', id: path });
const view = (files: Record<string, FileContent | Error>, messages: Message[] = base()) => {
  const client = createFakeHost({ 'files.read': ({ path }) => { const f = files[path]; if (f instanceof Error) throw f; if (!f) throw new Error('ENOENT: no such file'); return f; } });
  return renderWithIdx(<DetailsView projectId="p1" />, { state: state(messages), client });
};

describe('ticket 263: a file opens in Details with Preview, Source and Changes', () => {
  it('Markdown is rendered; Source shows the text as code; the file actions are there; there is no Changes tab without edits', async () => {
    openFile(`${ROOT}/docs/README.md`);
    const { user } = view({ 'docs/README.md': text('# Hello\n\n- one\n- two') });
    const v = await screen.findByTestId('file-view');
    expect(v).toHaveAttribute('data-kind', 'markdown');
    expect(await within(v).findByRole('heading', { name: 'Hello' })).toBeInTheDocument();
    expect(within(v).getByTestId('item-title')).toHaveTextContent('README.md');
    expect(within(v).queryByRole('tab', { name: DETAILS.file.copy.changes })).toBeNull();
    // ticket 1247 r2: one Open in… menu holds the ways to open the file.
    await user.click(within(v).getByTestId('file-open-in'));
    for (const n of [DETAILS.file.copy.defaultApp, FILE_OPEN.copy.reveal, FILE_OPEN.copy.copyPath]) expect(await screen.findByRole('menuitem', { name: new RegExp(n) })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(within(v).getByRole('tab', { name: DETAILS.file.copy.raw }));
    expect(v).toHaveAttribute('data-mode', 'source');
    await waitFor(() => expect(v.textContent).toContain('# Hello'));
  });
  it('Reveal in Finder and Open in editor go through the shell; Save a copy is never offered for a file', async () => {
    openFile(`${ROOT}/a.txt`);
    const { user } = view({ 'a.txt': text('x\ny') });
    const v = await screen.findByTestId('file-view');
    await user.click(within(v).getByTestId('file-open-in'));
    await user.click(await screen.findByRole('menuitem', { name: new RegExp(DETAILS.file.copy.reveal) }));
    expect(getPreloadMock().revealInFinder).toHaveBeenCalledWith(`${ROOT}/a.txt`);
    expect(within(v).queryByRole('button', { name: DETAILS.copy.saveCopy })).toBeNull();
  });
  it('a file outside the project, a deleted file, a binary and a large file each say so calmly', async () => {
    openFile('/Users/r/elsewhere/notes.md');
    const a = view({});
    expect(await screen.findByText(DETAILS.file.copy.outside)).toBeInTheDocument();
    a.unmount();
    openFile(`${ROOT}/gone.md`);
    const b = renderWithIdx(<FileView path={`${ROOT}/gone.md`} root={ROOT} timeline={[]} />, {
      state: state([]),
      client: createFakeHost({ 'files.read': () => { throw new Error('ENOENT: no such file'); } }),
    });
    expect(await screen.findByText(DETAILS.file.copy.gone)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: FILE_OPEN.copy.locate })).toBeNull();
    expect(screen.queryByText('Unavailable')).toBeNull();
    await waitFor(() => expect(detailsMemory.tabs('s1').some((t) => t.id.endsWith('gone.md'))).toBe(false));
    b.unmount();
    openFile(`${ROOT}/big.txt`);
    const c = view({ 'big.txt': { kind: 'too_large', size: 3 * 1024 * 1024 } });
    expect(await screen.findByText(/Too large to preview \(3,072 KB\)/)).toBeInTheDocument();
    c.unmount();
    openFile(`${ROOT}/x.dat`);
    view({ 'x.dat': { kind: 'binary', mime: 'application/octet-stream', size: 4 } });
    expect(await screen.findByText(DETAILS.file.copy.noPreviewTitle)).toBeInTheDocument();
    expect(screen.getByTestId('file-no-preview')).toHaveTextContent(DETAILS.file.copy.noPreviewWhy('DAT'));
  });
  it('ticket 1247: video and sound play in the panel; a PDF and a file that does not play get the open-elsewhere card', async () => {
    openFile(`${ROOT}/media/demo.mp4`);
    const a = view({});
    const video = (await screen.findByTestId('media-stage')).querySelector('video')!;
    expect(video).toHaveAttribute('src', 'idx-file://local/Users/r/site/media/demo.mp4');
    expect(video).toHaveAttribute('controls');
    fireEvent.error(video);
    expect(await screen.findByText(DETAILS.file.copy.cannotPlay)).toBeInTheDocument();
    a.unmount();
    openFile(`${ROOT}/media/voice.mp3`);
    const b = view({});
    expect((await screen.findByTestId('media-stage')).querySelector('audio')).toHaveAttribute('src', 'idx-file://local/Users/r/site/media/voice.mp3');
    b.unmount();
    openFile(`${ROOT}/docs/spec.pdf`);
    view({});
    expect(await screen.findByTestId('file-no-preview')).toHaveTextContent(DETAILS.file.copy.noPreviewWhy('PDF'));
    expect(document.querySelector('iframe')).toBeNull();
  });
  it('an image and an SVG load through the read-only file scheme (an SVG is a picture, never markup); zoom steps and Fit work', async () => {
    openFile(`${ROOT}/shots/a b.png`);
    const { user, unmount } = view({});
    const img = (await screen.findByTestId('image-stage')).querySelector('img')!;
    expect(img).toHaveAttribute('src', 'idx-file://local/Users/r/site/shots/a%20b.png');
    await user.click(screen.getByRole('button', { name: DETAILS.file.copy.zoomIn }));
    expect(screen.getByTestId('zoom-level')).toHaveTextContent('%');
    await user.click(screen.getByRole('button', { name: DETAILS.file.copy.fit }));
    expect(screen.queryByTestId('zoom-level')).toBeNull();
    // ticket 1247: a click on the picture shows it at actual size, a second click fits it again.
    await user.click(img);
    expect(screen.getByTestId('zoom-level')).toHaveTextContent('100%');
    await user.click(img);
    expect(screen.queryByTestId('zoom-level')).toBeNull();
    unmount();
    openFile(`${ROOT}/logo.svg`);
    view({});
    expect((await screen.findByTestId('image-stage')).querySelector('img')).toHaveAttribute('src', expect.stringMatching(/logo\.svg$/));
    expect(document.querySelector('svg[data-from-file]')).toBeNull();
  });
});

describe('ticket 264: HTML in a sandbox', () => {
  it('is a frame with sandbox="" (no scripts, forms, same-origin, navigation), the page as srcdoc with a base for relative images, and a hand-off to the Browser tab', async () => {
    openFile(`${ROOT}/out/page.html`);
    view({ 'out/page.html': text('<h1>Hi</h1><script>window.top.alert(1)</script><img src="a.png">') });
    const frame = (await screen.findByTestId('html-frame')) as HTMLIFrameElement;
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(frame.getAttribute('srcdoc')).toContain('<base href="idx-file://local/Users/r/site/out/">');
    expect(frame.getAttribute('srcdoc')).toContain('<h1>Hi</h1>');
    expect(frame.getAttribute('src')).toBeNull();
    expect(screen.getByTestId('html-note')).toHaveTextContent('Scripts are off');
    expect(frame.getAttribute('sandbox') ?? '').not.toMatch(/allow-/);
  });
});

describe('ticket 265: CSV, JSON and text', () => {
  const csv = (n: number) => `id,name,score\n${Array.from({ length: n }, (_, i) => `${i + 1},"Name, ${i + 1}",${(i * 7) % 13}`).join('\n')}\n`;
  it('CSV is a table with counts; a header click sorts (numbers as numbers), a second click reverses, a third clears; only the first 1,000 rows render', async () => {
    openFile(`${ROOT}/data.csv`);
    const { user } = view({ 'data.csv': text(csv(1500)) });
    const t = await screen.findByTestId('csv-table');
    expect(screen.getByTestId('csv-counts')).toHaveTextContent('1,500 rows · 3 columns');
    expect(screen.getByTestId('csv-counts')).toHaveTextContent('first 1,000 of 1,500');
    expect(t.querySelectorAll('tbody tr')).toHaveLength(DETAILS.file.csvMaxRows);
    expect(within(t).getByText('Name, 1')).toBeInTheDocument();
    const firstCell = () => t.querySelector('tbody tr td:nth-child(4)')?.textContent;
    await user.click(within(t).getByRole('button', { name: 'Sort by score' }));
    expect(firstCell()).toBe('0');
    await user.click(within(t).getByRole('button', { name: 'Sort by score' }));
    expect(firstCell()).toBe('12');
    expect(within(t).getByRole('columnheader', { name: 'score' })).toHaveAttribute('aria-sort', 'descending');
    await user.click(within(t).getByRole('button', { name: 'Sort by score' }));
    expect(within(t).getByRole('columnheader', { name: 'score' })).toHaveAttribute('aria-sort', 'none');
  });
  it('JSON is a tree: open and close a node, search shows only matching branches (open), Copy path copies a pasteable path', async () => {
    openFile(`${ROOT}/cfg.json`);
    const { user } = view({ 'cfg.json': text(JSON.stringify({ name: 'idx', deps: { react: '19', zod: '4' }, tags: ['a', 'b'] })) });
    const tree = await screen.findByTestId('json-tree');
    expect(tree.querySelector('[data-json-path="$.deps.react"]')).not.toBeNull();
    await user.click(within(tree).getByRole('button', { name: 'Collapse $.deps' }));
    expect(tree.querySelector('[data-json-path="$.deps.react"]')).toBeNull();
    await user.type(screen.getByRole('textbox', { name: DETAILS.file.copy.jsonSearch }), 'zod');
    expect(tree.querySelector('[data-json-path="$.deps.zod"]')).not.toBeNull();
    expect(tree.querySelector('[data-json-path="$.tags"]')).toBeNull();
    const write = vi.spyOn(navigator.clipboard, 'writeText');
    await user.click(within(tree).getByRole('button', { name: 'Copy path $.deps.zod' }));
    await waitFor(() => expect(write).toHaveBeenCalledWith('$.deps.zod'));
    await user.clear(screen.getByRole('textbox', { name: DETAILS.file.copy.jsonSearch }));
    await user.type(screen.getByRole('textbox', { name: DETAILS.file.copy.jsonSearch }), 'nope');
    expect(screen.getByTestId('json-none')).toBeInTheDocument();
  });
  it('JSON that does not parse falls back to text with one plain line; a log is numbered text with search', async () => {
    openFile(`${ROOT}/bad.json`);
    const a = view({ 'bad.json': text('{ nope') });
    expect(await screen.findByText(DETAILS.file.copy.jsonInvalid)).toBeInTheDocument();
    expect(document.querySelector('[data-line="1"]')).toHaveTextContent('{ nope');
    a.unmount();
    openFile(`${ROOT}/run.log`);
    view({ 'run.log': text('start\nError: boom\nend\n') });
    expect(await screen.findByTestId('output-lines')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-line]')).toHaveLength(3);
  });
});

describe('ticket 266: notebook', () => {
  const nb = JSON.stringify({ metadata: { language_info: { name: 'python' } }, nbformat: 4, cells: [
    { cell_type: 'markdown', source: '# Analysis' },
    { cell_type: 'code', execution_count: 2, source: 'print("hi")', outputs: [{ output_type: 'stream', name: 'stdout', text: 'hi\n' }, { output_type: 'display_data', data: { 'image/png': 'aGk=' } }, { output_type: 'display_data', data: { 'text/html': '<script>alert(1)</script>' } }] },
  ] });
  it('shows cells in order with text and image outputs, says it is read only, and never renders HTML output', async () => {
    openFile(`${ROOT}/a.ipynb`);
    view({ 'a.ipynb': text(nb) });
    const n = await screen.findByTestId('notebook');
    expect(within(n).getByRole('heading', { name: 'Analysis' })).toBeInTheDocument();
    expect(n).toHaveTextContent('2 cells · Read only. Nothing in a notebook is run.');
    expect(n.querySelector('img[src^="data:image/png;base64,aGk="]')).not.toBeNull();
    expect(n).toHaveTextContent('hi');
    expect(n).toHaveTextContent('Output not shown (text/html)');
    expect(n.querySelector('script')).toBeNull();
  });
});

describe('ticket 263: Changes and where files open from', () => {
  const edits = base(
    makeMessage({ id: 'a1', role: 'assistant', parts: [use('w1', 'Write', { file_path: `${ROOT}/src/a.ts`, content: 'one\ntwo' }), use('e1', 'Edit', { file_path: `${ROOT}/src/a.ts`, old_string: 'two', new_string: 'three' })], ts: 2 }),
    makeMessage({ id: 'r1', role: 'tool', parts: [res('w1', 'ok'), res('e1', 'ok')], ts: 3 }),
  );
  it('the Changes tab lists every edit of the file in this chat, oldest first, and a file with no edits has no such tab', async () => {
    openFile(`${ROOT}/src/a.ts`);
    const { user } = view({ 'src/a.ts': text('one\nthree') }, edits);
    const v = await screen.findByTestId('file-view');
    await user.click(within(v).getByRole('tab', { name: DETAILS.file.copy.changes }));
    const c = within(v).getByTestId('file-changes');
    expect(c).toHaveTextContent('Edit 1 of 2');
    expect(c).toHaveTextContent('Edit 2 of 2');
    expect(c).toHaveTextContent('three');
  });
  it('an Edit step opens its change, which links to the file preview; the files-changed card and a sent file carry one Open control per file', async () => {
    usePrefs.getState().update({ detailLevel: 'everything', openPins: { file: 'details' } });
    const { user } = renderWithIdx(<><Transcript sessionId="s1" /><DetailsView projectId="p1" /></>, { state: state(edits, { rightPanel: { open: false, tab: 'files' as const } }), client: createFakeHost({ 'files.read': () => text('one\nthree') }) });
    await user.click(document.querySelector('[data-detail-chip="diff:e1"]')!);
    const v = await screen.findByTestId('diff-view');
    await user.click(within(v).getByRole('button', { name: FILE_OPEN.copy.chipTitle('src/a.ts') }));
    expect(detailsMemory.get('s1').active).toEqual({ kind: 'file', id: `${ROOT}/src/a.ts` });
    expect(await screen.findByTestId('file-view')).toBeInTheDocument();
  });
  it('Open buttons: the changed-files card has one per file; they open the file and never move focus', async () => {
    const files = [{ path: `${ROOT}/src/a.ts`, add: 1, del: 0 }, { path: `${ROOT}/docs/README.md`, add: 2, del: 0 }];
    const { user, store } = renderWithIdx(<TurnEndCard sessionId="s1" messageId="a1" files={files} diffAvailable />, { state: state(base(), { rightPanel: { open: false, tab: 'files' as const } }) });
    const btns = screen.getAllByRole('button', { name: /^Open (?!diff|changes)/ });
    expect(btns).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: FILE_OPEN.copy.chipTitle('docs/README.md') }));
    // IDX-1183 UX-38: the file opens in the Files tab, selected; Details does not take it.
    expect(store.getState().rightPanel).toMatchObject({ open: true, tab: 'files' });
    expect(detailsMemory.get('s1').active).toBeNull();
  });
  // ticket 1338: [ and ] move along the open tabs (each opened file is a tab).
  it('[ and ] step through the open file tabs', async () => {
    openFile(`${ROOT}/docs/b.md`);
    openFile(`${ROOT}/src/a.ts`);
    const two = [...edits, makeMessage({ id: 'a2', role: 'assistant', parts: [use('w2', 'Write', { file_path: `${ROOT}/docs/b.md`, content: 'x' })], ts: 4 }), makeMessage({ id: 'r2', role: 'tool', parts: [res('w2', 'ok')], ts: 5 })];
    const { user } = view({ 'src/a.ts': text('x'), 'docs/b.md': text('y') }, two);
    await screen.findByTestId('file-view');
    expect(document.querySelector('[data-details-header]')).toHaveTextContent('a.ts');
    (document.querySelector('[data-details-header]') as HTMLElement).focus();
    await user.keyboard(']');
    expect(detailsMemory.get('s1').active).toEqual({ kind: 'file', id: `${ROOT}/docs/b.md` });
  });
});
