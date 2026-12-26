import { getPreloadMock as pm } from '../test/preloadMock';
import { filesViewOf, paneKey } from '../panes/paneStore';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { filesFoldScope } from '../panel/filesFoldScope';
import { foldMemory } from '../store/foldMemory';
import { DEFAULT_PREFS, migrateLinkMode, sanitizePrefs } from '../theme/prefs';
import { useToasts } from '../ui/Toast';
import { ChatLinksProvider, clearExistsCache } from './ChatLinks';
import { clearPathLookupCache } from './pathLookup';
import { SentText } from './SentText';

vi.mock('shiki', () => ({
  createCssVariablesTheme: () => ({ name: 'idx' }),
  codeToHtml: vi.fn(async (code: string) => `<pre class="shiki"><code>${code}</code></pre>`),
}));
const { Markdown } = await import('./Markdown');

/*
 * IDX-1331: web addresses and file paths in a chat open INSIDE the app on a plain click; ⌘-click, the hover button and the menu open
 * them outside. A path is a link only when a readable file or folder is there.
 */

const ROOT = '/Users/sam/notes';
const HOME = '/Users/sam';
/** What is on disk: a report outside the project, a page and a source file and a folder inside it. */
const DISK: Record<string, 'file' | 'dir'> = {
  '/Users/sam/Library/Caches/reports/REVIEW.html': 'file',
  '/Users/sam/Library/Caches/reports/shot.png': 'file',
  '/Users/sam/notes/site/index.html': 'file',
  '/Users/sam/notes/src/sync.ts': 'file',
  '/Users/sam/notes/src/queue': 'dir',
  '/Users/sam/Library/Caches/reports': 'dir',
};
const abs = (p: string) => (p === '~' ? HOME : p.startsWith('~/') ? `${HOME}/${p.slice(2)}` : p);

beforeEach(() => {
  clearExistsCache();
  clearPathLookupCache();
  vi.mocked(pm().pathInfo).mockImplementation(async (paths: string[]) => paths.map((p) => { const a = abs(p); const k = DISK[a]; return k ? { abs: a, kind: k, ...(k === 'file' ? { size: 10 } : {}) } : null; }));
});

const answer = (text: string) => renderWithIdx(<ChatLinksProvider projectId="p1" root={ROOT}><Markdown text={text} /></ChatLinksProvider>, { client: createFakeHost({}), state: { activeProjectId: 'p1' } });
const sent = (text: string) => renderWithIdx(<ChatLinksProvider projectId="p1" root={ROOT}><SentText text={text} /></ChatLinksProvider>, { client: createFakeHost({}) });

describe('IDX-1331 paths and addresses are shown as links, in full', () => {
  it('an answer: a `~/…` path in backticks, an absolute path, a path in the project and a web address are links; the whole text stays', async () => {
    const { container } = answer('Opened `~/Library/Caches/reports/REVIEW.html`. See /Users/sam/Library/Caches/reports/shot.png, src/sync.ts and https://example.com/docs/start for more.');
    const report = await screen.findByRole('link', { name: '~/Library/Caches/reports/REVIEW.html' });
    await screen.findByRole('link', { name: 'src/sync.ts' });
    await screen.findByRole('link', { name: '/Users/sam/Library/Caches/reports/shot.png' });
    await screen.findByRole('link', { name: 'src/sync.ts' });
    expect(container.querySelector('a[data-web-link]')).toHaveAttribute('href', 'https://example.com/docs/start');
    // The path in backticks is still code, inside the link, and takes the link colour (it used to look like any other code).
    expect(report.querySelector('code')).toHaveTextContent('~/Library/Caches/reports/REVIEW.html');
    expect(report.className).toContain('[&_code]:text-accent-text');
    expect(report).toHaveAttribute('data-file-link', '/Users/sam/Library/Caches/reports/REVIEW.html');
    // Nothing is shortened.
    expect(container).toHaveTextContent('Opened ~/Library/Caches/reports/REVIEW.html. See /Users/sam/Library/Caches/reports/shot.png, src/sync.ts and');
  });

  it('a message you sent: the address and the path that exists are links; the words are exactly what was typed', async () => {
    const text = 'Compare ~/Library/Caches/reports/REVIEW.html with https://example.com/a?b=1 and ~/nope/missing.html';
    const { container } = sent(text);
    await screen.findByRole('link', { name: '~/Library/Caches/reports/REVIEW.html' });
    expect(screen.getByRole('link', { name: 'https://example.com/a?b=1' })).toHaveAttribute('href', 'https://example.com/a?b=1');
    expect(screen.queryByRole('link', { name: '~/nope/missing.html' })).toBeNull();
    expect(container.querySelector('[data-sent-words] p')).toHaveTextContent(text);
  });

  it('a path that is not there is not a link, in an answer or in code', async () => {
    answer('Wrote `~/Library/Caches/reports/GONE.html` and /Users/sam/notes/src/none.ts');
    await waitFor(() => expect(pm().pathInfo).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('~/Library/Caches/reports/GONE.html').tagName).toBe('CODE');
  });

  it('nothing opens by itself: showing the links calls no opener', async () => {
    answer('`~/Library/Caches/reports/REVIEW.html` and https://example.com/x and `src/queue`');
    await screen.findByRole('link', { name: '~/Library/Caches/reports/REVIEW.html' });
    expect(pm().browser.newTab).not.toHaveBeenCalled();
    expect(pm().openExternal).not.toHaveBeenCalled();
    expect(pm().openInEditor).not.toHaveBeenCalled();
  });
});

describe('IDX-1331 a plain click opens inside the app', () => {
  it('a web address: the built-in browser (the default from this build on), not the default browser', async () => {
    const { user, store } = answer('Docs: [start here](https://example.com/docs/start)');
    await user.click(screen.getByRole('link', { name: 'start here' }));
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', 'https://example.com/docs/start');
    expect(pm().openExternal).not.toHaveBeenCalled();
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'browser' });
  });

  it('a local .html file, in the project or outside it: the built-in browser, as file://', async () => {
    const { user, store } = answer('`~/Library/Caches/reports/REVIEW.html` and site/index.html');
    await user.click(await screen.findByRole('link', { name: '~/Library/Caches/reports/REVIEW.html' }));
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', 'file:///Users/sam/Library/Caches/reports/REVIEW.html');
    await user.click(await screen.findByRole('link', { name: 'site/index.html' }));
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', 'file:///Users/sam/notes/site/index.html');
    // A local page is a report: the Reports tab comes to the front with it (the Browser tab would sit on an empty New tab).
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'files' }); // ticket 1930: Reports is a view inside Files
    expect(filesViewOf(paneKey(store.getState()))).toBe('reports');
    expect(pm().openInEditor).not.toHaveBeenCalled();
  });

  it('a folder of the project: the Files tab, with the tree opened down to it', async () => {
    const { user, store } = answer('The queue lives in `src/queue`.');
    await user.click(await screen.findByRole('link', { name: 'src/queue' }));
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'files' });
    expect(foldMemory.get(filesFoldScope('p1'), 'src')).toBe(true);
    expect(foldMemory.get(filesFoldScope('p1'), 'src/queue')).toBe(true);
    expect(store.getState().fileTarget).toMatchObject({ projectId: 'p1', path: 'src/queue', dir: true });
    expect(pm().openInEditor).not.toHaveBeenCalled();
  });
});

describe('IDX-1331 ⌘-click, the hover button and the menu open outside', () => {
  it('⌘-click: a web address goes to the default browser, a file to the default app, a folder to Finder', async () => {
    answer('[docs](https://example.com/docs) `src/sync.ts` `src/queue`');
    fireEvent.click(screen.getByRole('link', { name: 'docs' }), { metaKey: true });
    expect(pm().openExternal).toHaveBeenCalledWith('https://example.com/docs');
    fireEvent.click(await screen.findByRole('link', { name: 'src/sync.ts' }), { metaKey: true });
    expect(pm().openInEditor).toHaveBeenCalledWith('/Users/sam/notes/src/sync.ts', expect.anything());
    fireEvent.click(await screen.findByRole('link', { name: 'src/queue' }), { metaKey: true });
    // IDX-1333: a folder is revealed in Finder, never opened with the OS (a "folder" can be an app bundle macOS would launch).
    expect(pm().revealInFinder).toHaveBeenCalledWith('/Users/sam/notes/src/queue');
    expect(pm().openInEditor).not.toHaveBeenCalledWith('/Users/sam/notes/src/queue', expect.anything());
    expect(pm().browser.newTab).not.toHaveBeenCalled();
  });

  it('hover on a file link: one icon that opens it outside and says so; the full path shows under the link; Copy is in the menu', async () => {
    const { user } = answer('`~/Library/Caches/reports/REVIEW.html`');
    const link = await screen.findByRole('link', { name: '~/Library/Caches/reports/REVIEW.html' });
    await user.hover(link);
    // ticket 1339: the link bar: the full path first, then Open outside and Copy path.
    const bar = await waitFor(() => { const b = document.querySelector('[data-link-bar]'); if (!b) throw new Error('no bar'); return b as HTMLElement; });
    expect(bar.querySelector('[data-link-tip]')).toHaveTextContent('REVIEW.html');
    expect(bar.querySelectorAll('button')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Open outside: /Users/sam/Library/Caches/reports/REVIEW.html' }));
    expect(pm().openInEditor).toHaveBeenCalledWith('/Users/sam/Library/Caches/reports/REVIEW.html', expect.anything());
    expect(pm().browser.newTab).not.toHaveBeenCalled();
    fireEvent.contextMenu(link);
    await user.click(await screen.findByRole('menuitem', { name: 'Copy path' }));
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('/Users/sam/Library/Caches/reports/REVIEW.html'));
  });

  it('hover on a web link: the same icon opens the default browser', async () => {
    const { user } = answer('[docs](https://example.com/docs)');
    await user.hover(screen.getByRole('link', { name: 'docs' }));
    await user.click(await screen.findByRole('button', { name: /^Open in my browser: / }));
    expect(pm().openExternal).toHaveBeenCalledWith('https://example.com/docs');
  });

  it('right-click, the same names on every link: Open in IDX, Open outside, Copy path (a web link: Copy link), Reveal in Finder', async () => {
    const { user } = answer('`src/sync.ts` and [docs](https://example.com/docs)');
    fireEvent.contextMenu(await screen.findByRole('link', { name: 'src/sync.ts' }));
    let menu = await screen.findByRole('menu');
    expect([...menu.querySelectorAll('[role=menuitem]')].map((e) => e.textContent)).toEqual(['Open in IDX', 'Open outside', 'Copy path', 'Reveal in Finder']);
    await user.click(screen.getByRole('menuitem', { name: 'Reveal in Finder' }));
    expect(pm().revealInFinder).toHaveBeenCalledWith('/Users/sam/notes/src/sync.ts');
    fireEvent.contextMenu(screen.getByRole('link', { name: 'docs' }));
    menu = await screen.findByRole('menu');
    expect([...menu.querySelectorAll('[role=menuitem]')].map((e) => e.textContent)).toEqual(expect.arrayContaining(['Open in IDX', 'Open outside', 'Copy link']));
  });

  it('right-click on a path with a line (`src/sync.ts:12:5`): Copy path:line follows Copy path and copies the line too, as in the shared file menu', async () => {
    const { user } = answer('The bug is in `src/sync.ts:12:5`.');
    fireEvent.contextMenu(await screen.findByRole('link', { name: 'src/sync.ts:12:5' }));
    const menu = await screen.findByRole('menu');
    expect([...menu.querySelectorAll('[role=menuitem]')].map((e) => e.textContent)).toEqual(['Open in IDX', 'Open outside', 'Copy path', 'Copy path:line', 'Reveal in Finder']);
    await user.click(screen.getByRole('menuitem', { name: 'Copy path:line' }));
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('/Users/sam/notes/src/sync.ts:12:5'));
  });

  it('right-click on a folder of the project: Open in IDX shows it in the Files tab', async () => {
    const { user, store } = answer('`src/queue`');
    fireEvent.contextMenu(await screen.findByRole('link', { name: 'src/queue' }));
    const menu = await screen.findByRole('menu');
    expect([...menu.querySelectorAll('[role=menuitem]')].map((e) => e.textContent)).toEqual(['Open in IDX', 'Open outside', 'Copy path', 'Reveal in Finder']);
    await user.click(screen.getByRole('menuitem', { name: 'Open in IDX' }));
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'files' });
  });

  it('a folder outside the project: the Files pane cannot list it, so a click says why and offers Show in Finder (ticket 1569: it opens nothing itself); its menu has no Open in IDX', async () => {
    const { user } = answer('Reports are in `~/Library/Caches/reports`.');
    const dir = await screen.findByRole('link', { name: '~/Library/Caches/reports' });
    await user.click(dir);
    expect(pm().revealInFinder).not.toHaveBeenCalled();
    expect(pm().openInEditor).not.toHaveBeenCalled();
    const note = useToasts.getState().items.at(-1);
    expect(note).toMatchObject({ title: 'This folder is outside the project', description: "The Files pane lists this project's folder only." });
    note!.action!.onClick();
    expect(pm().revealInFinder).toHaveBeenCalledWith('/Users/sam/Library/Caches/reports');
    fireEvent.contextMenu(dir);
    const menu = await screen.findByRole('menu');
    expect([...menu.querySelectorAll('[role=menuitem]')].map((e) => e.textContent)).toEqual(['Open outside', 'Copy path', 'Reveal in Finder']);
  });

  it('one look for every link in a message: the link colour, an underline only on hover; a path in backticks keeps its code face', async () => {
    answer('`src/sync.ts`, src/sync.ts, https://example.com/a and [docs](https://example.com/docs)');
    await screen.findByRole('link', { name: 'src/sync.ts', description: '/Users/sam/notes/src/sync.ts' }).catch(() => null);
    await waitFor(() => expect(document.querySelectorAll('a[data-file-link]')).toHaveLength(2));
    const all = [...document.querySelectorAll<HTMLElement>('a[data-file-link], a[data-web-link]')];
    expect(all).toHaveLength(4);
    for (const a of all) expect(a.className.split(/\s+/)).toEqual(expect.arrayContaining(['text-accent-text', '[&_code]:text-accent-text', 'no-underline', 'hover:underline']));
    expect(new Set(all.map((a) => a.className.replace(' cursor-pointer', ''))).size).toBe(1);
    expect(document.querySelector('a[data-file-link] code')).not.toBeNull();
    expect(document.querySelector('[data-smart-link]')).toBeNull();
  });
});

describe('IDX-1331 the default is inside the app, for new and existing profiles, unless the person chose', () => {
  it('a new profile opens links in the built-in browser', () => {
    expect(DEFAULT_PREFS.linkMode).toBe('panel');
    expect(sanitizePrefs({}).linkMode).toBe('panel');
  });
  it('an older profile whose stored value is the old default follows the new one', () => {
    expect(migrateLinkMode('browser', false)).toBe('panel');
    expect(sanitizePrefs({ linkMode: 'browser' })).toMatchObject({ linkMode: 'panel', linkModeChosen: false });
  });
  it('a choice made in Settings is kept: "Default browser" picked from this build on, and "Ask each time" from any build', () => {
    expect(sanitizePrefs({ linkMode: 'browser', linkModeChosen: true })).toMatchObject({ linkMode: 'browser', linkModeChosen: true });
    expect(sanitizePrefs({ linkMode: 'ask' })).toMatchObject({ linkMode: 'ask', linkModeChosen: true });
    expect(sanitizePrefs({ linkMode: 'panel' }).linkMode).toBe('panel');
  });
  it('how files open is unchanged: inside the app', () => {
    expect(DEFAULT_PREFS.fileOpen).toBe('idx');
  });
});
