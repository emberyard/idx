import { getPreloadMock as pm } from '../test/preloadMock';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { ChatLinksProvider, clearExistsCache } from './ChatLinks';

vi.mock('shiki', () => ({
  createCssVariablesTheme: () => ({ name: 'idx' }),
  codeToHtml: vi.fn(async (code: string) => `<pre class="shiki"><code>${code}</code></pre>`),
}));
const { Markdown } = await import('./Markdown');

const ROOT = '/Users/r/fit';
/** A project with design/fitness-screens-v0.html, card-top.png and src/app.ts on disk. */
function host() {
  return createFakeHost({
    'files.tree': ({ dir }) => {
      const files: Record<string, string[]> = { '': ['card-top.png'], design: ['fitness-screens-v0.html'], src: ['app.ts'] };
      return (files[dir ?? ''] ?? []).map((name) => ({ name, path: dir ? `${dir}/${name}` : name, kind: 'file' as const }));
    },
  });
}
const renderChat = (text: string) => renderWithIdx(
  <ChatLinksProvider projectId="p1" root={ROOT}><Markdown text={text} /></ChatLinksProvider>, { client: host() },
);

beforeEach(() => clearExistsCache());

describe('IDX-151 web links in the chat', () => {
  it('a click follows Open links in (IDX-1331: the default is the built-in browser)', async () => {
    const { user, store } = renderChat('See [the doc](https://docs.google.com/document/d/1/edit).');
    await user.click(screen.getByRole('link', { name: 'the doc' }));
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', 'https://docs.google.com/document/d/1/edit');
    expect(pm().openExternal).not.toHaveBeenCalled();
    expect(store.getState().rightPanel.tab).toBe('browser');
  });

  it('⌘-click opens the other way (your browser, when the setting is the built-in browser)', async () => {
    renderChat('Artifact: https://claude.ai/artifact/abc');
    fireEvent.click(screen.getByRole('link', { name: 'https://claude.ai/artifact/abc' }), { metaKey: true });
    expect(pm().openExternal).toHaveBeenCalledWith('https://claude.ai/artifact/abc');
    expect(pm().browser.newTab).not.toHaveBeenCalled();
  });

  it('right-click offers Open in IDX, Open outside and Copy link', async () => {
    const { user } = renderChat('[Figma](https://www.figma.com/design/x)');
    fireEvent.contextMenu(screen.getByRole('link', { name: 'Figma' }));
    const menu = await screen.findByRole('menu');
    expect([...menu.querySelectorAll('[role=menuitem]')].map((e) => e.textContent)).toEqual(['Open in IDX', 'Open outside', 'Copy link']);
    await user.click(screen.getByRole('menuitem', { name: 'Copy link' }));
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('https://www.figma.com/design/x'));
  });

  it('ticket 1339: hover shows the link bar (the address, Open outside, Copy link); nothing is drawn beside the link at rest', async () => {
    const { user } = renderChat('[x](https://example.com/a)');
    expect(screen.queryByRole('button', { name: /^Copy link/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Open in my browser: / })).toBeNull();
    await user.hover(screen.getByRole('link', { name: 'x' }));
    expect(await screen.findByRole('button', { name: 'Copy link' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Open in my browser: / }));
    expect(pm().openExternal).toHaveBeenCalledWith('https://example.com/a');
    expect(pm().browser.newTab).not.toHaveBeenCalled();
  });

  it('other schemes are shown, never followed', async () => {
    renderChat('[run](javascript:alert(1)) and [app](vscode://open)');
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('run')).toBeInTheDocument();
  });
});

describe('IDX-152 files Claude mentions', () => {
  it('inline-code and prose paths that exist become links; a missing one stays text', async () => {
    renderChat('Built `design/fitness-screens-v0.html` and card-top.png; `design/missing.html` is next.');
    await screen.findByRole('link', { name: 'design/fitness-screens-v0.html' });
    await screen.findByRole('link', { name: 'card-top.png' });
    expect(screen.queryByRole('link', { name: 'design/missing.html' })).toBeNull();
    expect(screen.getByText('design/missing.html').tagName).toBe('CODE');
  });

  it('HTML opens in the Browser panel as file://; other project files in the Files viewer', async () => {
    const { user, store } = renderChat('`design/fitness-screens-v0.html` and src/app.ts');
    await user.click(await screen.findByRole('link', { name: 'design/fitness-screens-v0.html' }));
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', 'file:///Users/r/fit/design/fitness-screens-v0.html');
    await user.click(await screen.findByRole('link', { name: 'src/app.ts' }));
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'files' });
    expect(store.getState().fileTarget).toMatchObject({ projectId: 'p1', path: 'src/app.ts' });
  });

  it('a file link menu copies the absolute path and reveals it in Finder', async () => {
    const { user } = renderChat('see card-top.png');
    fireEvent.contextMenu(await screen.findByRole('link', { name: 'card-top.png' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Reveal in Finder' }));
    expect(pm().revealInFinder).toHaveBeenCalledWith('/Users/r/fit/card-top.png');
  });

  it('without a transcript (a file preview) paths stay text and links open externally', async () => {
    const { user } = renderWithIdx(<Markdown text={'`src/app.ts` [d](https://example.com)'} />, { client: host() });
    expect(screen.getByText('src/app.ts').tagName).toBe('CODE');
    await user.click(screen.getByRole('link', { name: 'd' }));
    expect(pm().openExternal).toHaveBeenCalledWith('https://example.com');
  });
});
