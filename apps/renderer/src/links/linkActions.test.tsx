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
const RUN_VIEW = readFileSync(join(process.cwd(), 'src/agentruns/RunView.tsx'), 'utf8');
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
 * IDX-1331: the one thing a link shows on hover is a small "open the other way" icon right after its last word, in the same line. It
 * takes no room, so nothing moves. There is no pop-up box and no bar; Copy is in the right-click menu; the full address or path is
 * the link's tip, shown under the link.
 */
describe('the hover icon of a link', () => {
  it('sits right after the link, in the line, and takes no room', () => {
    renderReply('See https://github.com/emberyard/idx/pull/1129 once the reply continues.');
    const link = document.querySelector('a[data-web-link]') as HTMLElement;
    const group = link.closest('[class~="group/link"]') as HTMLElement;
    const out = group.querySelector('[data-link-out]') as HTMLElement;
    expect(link.compareDocumentPosition(out) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // A zero-size inline anchor: the words after the link stay exactly where they were.
    expect(out.className.split(/\s+/)).toEqual(expect.arrayContaining(['inline-block', 'h-0', 'w-0']));
    // The icon's backing floats over what follows and shows only on hover or keyboard focus.
    const backing = out.firstElementChild as HTMLElement;
    expect(backing.className.split(/\s+/)).toEqual(expect.arrayContaining(['absolute', 'opacity-0', 'group-hover/link:opacity-100', 'group-focus-within/link:opacity-100']));
    expect(backing.querySelector('button')).not.toBeNull();
    expect(group.querySelectorAll('button')).toHaveLength(1);
    expect(group.nextSibling?.textContent ?? '').toMatch(/once the reply continues/);
    // No bar above the line and no pop-up tip any more.
    expect(document.querySelector('[data-link-actions]')).toBeNull();
    expect(CSS).not.toContain('[data-link-actions]');
    expect(LINK_PARTS).not.toMatch(/LINK_TIP_GAP|linkActionsAlign/);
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

  it('keyboard reaches the icon right after the link', async () => {
    const { user } = renderReply('Read [the notes](https://example.com/docs) once the reply continues.');
    const plain = screen.getByRole('link', { name: 'the notes' });
    plain.focus();
    await user.tab();
    expect(plain.closest('[class~="group/link"]')?.querySelector('[data-other-way]')).toHaveFocus();
  });

  it('a file path has the same icon and the same look; hovering it shows the full path under the link', async () => {
    const { user } = renderReply(`Open ${FILE} once the notes are in.`);
    const file = await screen.findByRole('link', { name: FILE });
    expect(file).toHaveAttribute('data-file-link', FILE);
    await user.hover(file);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(FILE);
    expect(file.className.split(/\s+/)).toEqual(expect.arrayContaining(['text-accent-text', 'no-underline', 'hover:underline']));
    const out = file.closest('[class~="group/link"]')?.querySelector('[data-link-out] button');
    expect(out).toHaveAccessibleName(`Open outside: ${FILE}`);
    expect(document.body.textContent).toMatch(/once the notes are in/);
  });

  it('a run result uses the same message body as the thread', () => {
    expect(RUN_VIEW).toContain('LazyMarkdown as Markdown');
    expect(RUN_VIEW).toContain('<Markdown text={result} />');
  });

  it('the icon opens the other way', async () => {
    const { user } = renderReply('[doc](https://example.com/docs)');
    await waitFor(() => expect(screen.getByRole('button', { name: /^Open outside: / })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /^Open outside: / }));
    expect(pm().openExternal).toHaveBeenCalledWith('https://example.com/docs');
    expect(pm().browser.newTab).not.toHaveBeenCalled();
  });
});
