import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatLinksProvider, clearExistsCache } from '../chat/ChatLinks';
import { clearPathLookupCache } from '../chat/pathLookup';
import type { PathInfo } from '../host/preload';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';

vi.mock('shiki', () => ({
  createCssVariablesTheme: () => ({ name: 'lab' }),
  codeToHtml: vi.fn(async (code: string) => `<pre class="shiki"><code>${code}</code></pre>`),
}));
const { Markdown } = await import('../chat/Markdown');

const CSS = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8');
const LINK_PARTS = readFileSync(join(process.cwd(), 'src/links/LinkParts.tsx'), 'utf8');
const RUN_VIEW = readFileSync(join(process.cwd(), 'src/info/RowDetail.tsx'), 'utf8');
const FILE = '/tmp/link-actions/src/links/LinkParts.tsx';

const renderReply = (text: string) => renderWithIdx(
  <div data-transcript-scroller>
    <ChatLinksProvider projectId="p1" root="/tmp/link-actions"><Markdown text={text} /></ChatLinksProvider>
  </div>,
  { client: createFakeHost() },
);

beforeEach(() => {
  usePrefs.getState().update({ ...DEFAULT_PREFS, linkMode: 'panel' });
  clearExistsCache();
  clearPathLookupCache();
  pm().pathInfo = vi.fn(async (paths: string[]) => paths.map((abs): PathInfo => ({ abs, kind: 'file' })));
});

/*
 * ticket 1339 (was IDX-1331's inline icon): a link in running text shows nothing beside it at rest, so no paragraph moves. On hover or
 * keyboard focus a small bar floats under the link's end in the shared layer: the full address or path, the other way, Copy.
 */
describe('the link bar', () => {
  it('nothing sits beside the link at rest; hovering shows the bar in the shared layer, not in the paragraph', async () => {
    const { user } = renderReply('See https://github.com/emberyard/idx/pull/1129 once the reply continues.');
    const link = document.querySelector('a[data-web-link]') as HTMLElement;
    const para = link.closest('p')!;
    expect(para.querySelectorAll('button')).toHaveLength(0);
    expect(document.querySelector('[data-link-bar]')).toBeNull();
    expect(para.textContent).toMatch(/pull\/1129 once the reply continues/);
    await user.hover(link);
    const bar = await waitFor(() => { const b = document.querySelector('[data-link-bar]'); if (!b) throw new Error('no bar'); return b as HTMLElement; });
    expect(para.contains(bar)).toBe(false);
    expect(bar.className).toContain('layer-menu');
    expect(bar.querySelector('[data-link-tip]')).toHaveTextContent('1129');
    expect([...bar.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Open in my browser', 'Copy link']);
    expect(CSS).not.toContain('[data-link-out]');
    expect(LINK_PARTS).not.toMatch(/LINK_TIP_GAP|linkActionsAlign|w-control-xs/);
  });

  it('an address is shown as written, in the one link look', () => {
    renderReply('Merged https://github.com/emberyard/idx/pull/1129 and https://acme.atlassian.net/browse/ACME-12 and [the notes](https://example.com/docs).');
    const pr = screen.getByRole('link', { name: 'https://github.com/emberyard/idx/pull/1129' });
    expect(pr).toHaveAttribute('href', 'https://github.com/emberyard/idx/pull/1129');
    expect(screen.getByRole('link', { name: 'https://acme.atlassian.net/browse/ACME-12' })).toBeInTheDocument();
    expect(document.querySelector('[data-smart-link], [data-smart-mark]')).toBeNull();
    const looks = new Set([...document.querySelectorAll('a[data-web-link]')].map((a) => a.className));
    expect(looks.size).toBe(1);
    expect(pr.className.split(/\s+/)).toEqual(expect.arrayContaining(['text-accent-text', 'no-underline', 'hover:underline', 'focus-ring']));
  });

  it('keyboard: focus on the link shows the bar, Tab enters it, Tab past its last button goes on', async () => {
    const { user } = renderReply('Read [the notes](https://example.com/docs) once the reply continues.');
    const plain = screen.getByRole('link', { name: 'the notes' });
    await user.keyboard('{Shift}');
    plain.focus();
    const out = await screen.findByRole('button', { name: /^Open in my browser: / });
    await user.tab();
    expect(out).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Copy link' })).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('[data-link-bar]:not([data-closing])')).toBeNull());
  });

  it('a file path has the same bar and the same look: the full path first', async () => {
    const { user } = renderReply(`Open ${FILE} once the notes are in.`);
    const file = await screen.findByRole('link', { name: FILE });
    expect(file).toHaveAttribute('data-file-link', FILE);
    expect(file.className.split(/\s+/)).toEqual(expect.arrayContaining(['text-accent-text', 'no-underline', 'hover:underline']));
    await user.hover(file);
    expect(await screen.findByRole('button', { name: `Open outside: ${FILE}` })).toBeInTheDocument();
    expect(document.querySelector('[data-link-tip]')).toHaveTextContent(FILE.split('/').at(-1)!);
    expect(screen.getByRole('button', { name: 'Copy path' })).toBeInTheDocument();
    expect(document.body.textContent).toMatch(/once the notes are in/);
  });

  it('a run result uses the same message body as the thread', () => {
    expect(RUN_VIEW).toContain('LazyMarkdown as Markdown');
    expect(RUN_VIEW).toContain('<Markdown text={result} />');
  });

  it('the bar opens the other way', async () => {
    const { user } = renderReply('[doc](https://example.com/docs)');
    await user.hover(screen.getByRole('link', { name: 'doc' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Open in my browser: / })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /^Open in my browser: / }));
    expect(pm().openExternal).toHaveBeenCalledWith('https://example.com/docs');
    expect(pm().browser.newTab).not.toHaveBeenCalled();
  });
});
