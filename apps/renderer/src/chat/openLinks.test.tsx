import { getPreloadMock as pm } from '../test/preloadMock';
import { filesViewOf, paneKey } from '../panes/paneStore';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PathInfo } from '../host/preload';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { ChatLinksProvider, clearExistsCache } from './ChatLinks';
import { clearPathLookupCache } from './pathLookup';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
vi.mock('shiki', () => ({
  createCssVariablesTheme: () => ({ name: 'idx' }),
  // Shiki paints one `.line` span per line, split into token spans (a path may cross two of them).
  codeToHtml: vi.fn(async (code: string) => `<pre class="shiki"><code>${code.split('\n').map((l) => {
    const cut = Math.floor(l.length / 2);
    return `<span class="line"><span>${esc(l.slice(0, cut))}</span><span>${esc(l.slice(cut))}</span></span>`;
  }).join('\n')}</code></pre>`),
}));
const { Markdown } = await import('./Markdown');

/** IDX-634: the Grok sandbox from Rahul's screenshot (27 Oct): a folder with spaces in it. */
const SB = '/Users/you/Library/Application Support/IDX/sandboxes/2026-10-26-sandbox-r6v6rz';
const HOME = '/Users/you';
const DISK: Record<string, 'file' | 'dir'> = {
  [`${SB}/design-bench/skill-test-2/grok.html`]: 'file',
  [`${SB}/design-bench/skill-test-2/gemini.html`]: 'file',
  [`${SB}/design-bench/skill-test-2`]: 'dir',
  [`${SB}/notes.md`]: 'file',
  [`${HOME}/Desktop/report.pdf`]: 'file',
  ['/tmp/prompt-material-grok.txt']: 'file',
};

function onDisk() {
  pm().pathInfo = vi.fn(async (paths: string[]) => paths.map((p): PathInfo | null => {
    const abs = p.startsWith('~/') ? `${HOME}/${p.slice(2)}` : p;
    const kind = DISK[abs.replace(/\/+$/, '')];
    return kind ? { abs, kind } : null;
  }));
}
const renderChat = (text: string) => renderWithIdx(
  <ChatLinksProvider projectId="p1" root={SB}><Markdown text={text} /></ChatLinksProvider>, { client: createFakeHost({}), state: { activeProjectId: 'p1' } },
);

beforeEach(() => { clearExistsCache(); clearPathLookupCache(); onDisk(); });

const enc = (p: string) => `file://${p.replace(/ /g, '%20')}`;

describe('IDX-634 files and links in chat open in one predictable place', () => {
  it('(a) a Markdown link to a file:// URL with %20 opens the page in the built-in browser, in its Reports tab (IDX-1331)', async () => {
    const { user, store } = renderChat(`[Grok](${enc(`${SB}/design-bench/skill-test-2/grok.html`)})`);
    await user.click(await screen.findByRole('link', { name: 'Grok' }));
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', enc(`${SB}/design-bench/skill-test-2/grok.html`));
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'files' }); // ticket 1930: Reports is a view inside Files
    expect(filesViewOf(paneKey(store.getState()))).toBe('reports');
  });

  it('(b) file:// URLs on their own lines of a fenced block are links, one per line', async () => {
    const { user } = renderChat(['```', enc(`${SB}/design-bench/skill-test-2/grok.html`), enc(`${SB}/design-bench/skill-test-2/gemini.html`), '```'].join('\n'));
    await waitFor(() => expect(document.querySelectorAll('a[data-code-link]')).toHaveLength(2));
    const links = [...document.querySelectorAll<HTMLAnchorElement>('a[data-code-link]')];
    expect(links.map((a) => a.dataset['fileLink'])).toEqual([`${SB}/design-bench/skill-test-2/grok.html`, `${SB}/design-bench/skill-test-2/gemini.html`]);
    expect(links[0]!.textContent).toBe(enc(`${SB}/design-bench/skill-test-2/grok.html`));
    await user.click(links[1]!);
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', enc(`${SB}/design-bench/skill-test-2/gemini.html`));
  });

  it('(c) inline code relative to the chat folder, and a shortened path the same message names in full', async () => {
    renderChat([
      'Grok (`skill-test-2/grok.html`) and `design-bench/skill-test-2/gemini.html`; `missing/a.html` is not there.',
      '```', enc(`${SB}/design-bench/skill-test-2/grok.html`), '```',
    ].join('\n'));
    const short = await screen.findByRole('link', { name: 'skill-test-2/grok.html' });
    expect(short).toHaveAttribute('data-file-link', `${SB}/design-bench/skill-test-2/grok.html`);
    await screen.findByRole('link', { name: 'design-bench/skill-test-2/gemini.html' });
    expect(screen.getByText('missing/a.html').closest('a')).toBeNull();
  });

  it('(d) absolute paths with spaces: in prose, in inline code, and as a whole code line', async () => {
    renderChat([
      `Saved ${SB}/notes.md.`,
      `Open \`${SB}/design-bench/skill-test-2/grok.html\``,
      '```text', `${SB}/design-bench/skill-test-2/gemini.html`, '```',
    ].join('\n\n'));
    await screen.findByRole('link', { name: `${SB}/notes.md` });
    await screen.findByRole('link', { name: `${SB}/design-bench/skill-test-2/grok.html` });
    await waitFor(() => expect(document.querySelector('a[data-code-link]')?.getAttribute('data-file-link')).toBe(`${SB}/design-bench/skill-test-2/gemini.html`));
  });

  it('~ paths and :line suffixes resolve; a folder of the project shows in the Files tab, and ⌘-click opens it in Finder (IDX-1331)', async () => {
    const { user, store } = renderChat('Report: ~/Desktop/report.pdf and the folder `design-bench/skill-test-2`');
    const pdf = await screen.findByRole('link', { name: '~/Desktop/report.pdf' });
    expect(pdf).toHaveAttribute('data-file-link', `${HOME}/Desktop/report.pdf`);
    const dir = await screen.findByRole('link', { name: 'design-bench/skill-test-2' });
    expect(dir).toHaveAttribute('data-link-kind', 'dir');
    await user.click(dir);
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'files' });
    expect(pm().openInEditor).not.toHaveBeenCalled();
    fireEvent.click(dir, { metaKey: true });
    expect(pm().revealInFinder).toHaveBeenCalledWith(`${SB}/design-bench/skill-test-2`); // IDX-1333: revealed, never opened with the OS
    expect(pm().openInEditor).not.toHaveBeenCalled();
  });

  it('⌘-click opens the file in the editor / default app; right-click has Open in IDX, Open outside, Copy path, Reveal in Finder (IDX-1331)', async () => {
    renderChat('Prompt: /tmp/prompt-material-grok.txt');
    const a = await screen.findByRole('link', { name: '/tmp/prompt-material-grok.txt' });
    fireEvent.click(a, { metaKey: true });
    expect(pm().openInEditor).toHaveBeenCalledWith('/tmp/prompt-material-grok.txt', expect.anything());
    fireEvent.contextMenu(a);
    for (const n of ['Open in IDX', 'Open outside', 'Copy path', 'Reveal in Finder']) expect(await screen.findByRole('menuitem', { name: n })).toBeInTheDocument();
  });

  it('a URL inside a code block opens in the Browser panel; a path that is not on disk is never a link', async () => {
    const { user } = renderChat(['```sh', 'curl https://example.com/a.json', 'cat /tmp/nope/missing.txt', '```'].join('\n'));
    await waitFor(() => expect(document.querySelectorAll('a[data-code-link]')).toHaveLength(1));
    await user.click(document.querySelector<HTMLAnchorElement>('a[data-code-link]')!);
    expect(pm().browser.newTab).toHaveBeenCalledWith(expect.anything(), 'https://example.com/a.json');
    expect(pm().openExternal).not.toHaveBeenCalled();
  });

  it('paths are checked in one batched call per render, and never block the text', async () => {
    renderChat('`a/one.md` `a/two.md` `a/three.md`');
    expect(screen.getByText('a/one.md')).toBeInTheDocument();
    await waitFor(() => expect(pm().pathInfo).toHaveBeenCalledTimes(1));
  });
});
