import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatLinksProvider } from '../chat/ChatLinks';
import type { BrowserState, BrowserTab } from '../host/preload';
import { BrowserView } from '../panel/BrowserView';
import { OutputBlock } from '../chat/ToolStep';
import { LinkModeRow, LinkSitesRow } from '../settings/LinkSettings';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, sanitizePrefs, usePrefs } from '../theme/prefs';
import { useToasts } from '../ui';
import { forgetSignInUrls, rememberSignInUrl } from './classify';
import { openTerminalLink, setHoveredTerminalLink, TerminalLinkMenu } from './TerminalLinks';
import { LinkChooser } from './LinkChooser';
import { clearLoginWarnings } from './loginWarning';
import { clearLastOpened, lastOpened, openLastTheOtherWay, openLink, setPanelOpener } from './openLink';

vi.mock('shiki', () => ({
  createCssVariablesTheme: () => ({ name: 'idx' }),
  codeToHtml: vi.fn(async (code: string) => `<pre class="shiki"><code>${code}</code></pre>`),
}));
const { Markdown } = await import('../chat/Markdown');

const PLAIN = 'https://example.com/docs?token=SECRET';
const SIGN_IN = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=1&response_type=code&state=SECRETSTATE';
const setMode = (linkMode: 'panel' | 'browser' | 'ask') => usePrefs.getState().update({ linkMode });
const toasts = () => useToasts.getState().items;

beforeEach(() => {
  usePrefs.getState().update({ ...DEFAULT_PREFS });
  useToasts.setState({ items: [] });
  forgetSignInUrls();
  clearLastOpened();
  setPanelOpener(null);
});

const renderChat = (text: string) => renderWithIdx(
  <ChatLinksProvider projectId="p1" root="/Users/r/p"><Markdown text={text} /><LinkChooser /></ChatLinksProvider>, { client: createFakeHost() },
);

describe('ticket 294 Settings > General > Open links in', () => {
  it('IDX-1331: the built-in browser is the default; each choice is stored', async () => {
    expect(usePrefs.getState().linkMode).toBe('panel');
    const { user } = renderWithIdx(<><LinkModeRow /><LinkSitesRow /></>);
    const row = document.querySelector('[data-setting-key="linkMode"]') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /Open links in/ }));
    expect((await screen.findAllByRole('menuitemcheckbox')).map((t) => t.textContent)).toEqual(['Built-in browser', 'Default browser', 'Ask each time']);
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Default browser' }));
    expect(usePrefs.getState()).toMatchObject({ linkMode: 'browser', linkModeChosen: true });
    // Away from the default the row also offers its Reset; the first control is the choice itself.
    await user.click(within(row).getAllByRole('button', { name: /Open links in/ }).find((b) => b.hasAttribute('aria-haspopup'))!);
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Ask each time' }));
    expect(usePrefs.getState().linkMode).toBe('ask');
  });
  it('the sites the user chose are listed and removable; nothing is permanent silently', async () => {
    usePrefs.getState().update({ linkSites: { 'example.com': 'browser', 'a.dev': 'panel' } });
    const { user } = renderWithIdx(<><LinkModeRow /><LinkSitesRow /></>);
    const list = screen.getByTestId('link-sites');
    expect(list.textContent).toContain('a.dev: the built-in browser');
    expect(list.textContent).toContain('example.com: your browser');
    await user.click(screen.getByRole('button', { name: 'Remove example.com' }));
    expect(usePrefs.getState().linkSites).toEqual({ 'a.dev': 'panel' });
    await user.click(screen.getByRole('button', { name: 'Remove a.dev' }));
    expect(screen.queryByTestId('link-sites')).toBeNull();
  });
  it('stored prefs are sanitised', () => {
    expect(sanitizePrefs({ linkMode: 'evil', linkSites: { 'a.b': 'browser', 'c.d': 'rm -rf', 'e.f': 7 } })).toMatchObject({ linkMode: 'panel', linkSites: { 'a.b': 'browser' } });
  });
});

describe('ticket 294 a click follows the setting, the other way is one step', () => {
  it('Built-in: click -> panel, ⌘-click -> browser', async () => {
    setMode('panel');
    const { user } = renderChat(`[doc](${PLAIN})`);
    await user.click(screen.getByRole('link', { name: 'doc' }));
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', PLAIN);
    expect(pm().openExternal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('link', { name: 'doc' }), { metaKey: true });
    expect(pm().openExternal).toHaveBeenCalledWith(PLAIN);
  });
  it('Default browser: click -> browser, ⌘-click -> panel', async () => {
    setMode('browser');
    const { user } = renderChat(`[doc](${PLAIN})`);
    await user.click(screen.getByRole('link', { name: 'doc' }));
    expect(pm().openExternal).toHaveBeenCalledWith(PLAIN);
    expect(pm().browser.newTab).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('link', { name: 'doc' }), { metaKey: true });
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', PLAIN);
  });
  it('Enter on a focused link opens by the setting; ⌘↵ the other way', async () => {
    setMode('panel');
    const { user } = renderChat(`[doc](${PLAIN})`);
    await user.tab();
    expect(screen.getByRole('link', { name: 'doc' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(pm().browser.newTab).toHaveBeenCalledTimes(1);
    expect(pm().openExternal).not.toHaveBeenCalled();
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    expect(pm().openExternal).toHaveBeenCalledWith(PLAIN);
    expect(pm().browser.newTab).toHaveBeenCalledTimes(1);
  });
  it('IDX-1247: a link in message text is calm: the link colour, no underline until hover, and a long URL may break anywhere', () => {
    renderChat(`[doc](${PLAIN})`);
    const a = screen.getByRole('link', { name: 'doc' });
    expect(a.className).toMatch(/\btext-accent-text\b/);
    expect(a.className).toMatch(/\bno-underline\b/);
    expect(a.className).toMatch(/\bhover:underline\b/);
    expect(a.className).toContain('[overflow-wrap:anywhere]');
  });
  it('IDX-1331: an address is shown as written (never a short chip), opens the same way, and keeps the full address as href', async () => {
    setMode('browser');
    const pr = 'https://github.com/emberyard/idx/pull/1162';
    const { user } = renderChat(`Merged in ${pr} and tracked in emberyard/idx#38. Read https://developer.mozilla.org/en-US/docs/Web/CSS/aspect-ratio too.`);
    const prLink = screen.getByRole('link', { name: pr });
    expect(prLink).toHaveAttribute('href', pr);
    expect(document.querySelector('[data-smart-link], [data-smart-mark]')).toBeNull();
    expect(screen.getByRole('link', { name: 'emberyard/idx#38' })).toHaveAttribute('href', 'https://github.com/emberyard/idx/issues/38');
    expect(screen.getByRole('link', { name: 'https://developer.mozilla.org/en-US/docs/Web/CSS/aspect-ratio' })).toBeInTheDocument();
    await user.click(prLink);
    expect(pm().openExternal).toHaveBeenCalledWith(pr);
  });
  it('words the agent chose stay; a sign-in address still goes to the browser', async () => {
    setMode('panel');
    const { user } = renderChat(`[the review](https://github.com/emberyard/idx/pull/7) and ${SIGN_IN}`);
    expect(screen.getByRole('link', { name: 'the review' })).toHaveAttribute('href', 'https://github.com/emberyard/idx/pull/7');
    await user.click(screen.getByRole('link', { name: SIGN_IN }));
    expect(pm().openExternal).toHaveBeenCalledWith(SIGN_IN);
    expect(pm().browser.newTab).not.toHaveBeenCalled();
  });
  it('the hover icon opens the other way, and says which way that is', async () => {
    setMode('panel');
    const { user } = renderChat(`[doc](${PLAIN})`);
    await user.hover(screen.getByRole('link', { name: 'doc' }));
    const btn = await screen.findByRole('button', { name: /^Open in my browser: / });
    expect(btn).toHaveAttribute('data-other-way', 'outside');
    await user.click(btn);
    expect(pm().openExternal).toHaveBeenCalledWith(PLAIN);
    expect(pm().browser.newTab).not.toHaveBeenCalled();
    setMode('browser');
    await user.hover(screen.getByRole('link', { name: 'doc' }));
    expect(await screen.findByRole('button', { name: /^Open in IDX: / })).toHaveAttribute('data-other-way', 'here');
  });
  it('the right-click menu has both choices, the per-site choices and Copy link', async () => {
    const { user } = renderChat(`[doc](${PLAIN})`);
    fireEvent.contextMenu(screen.getByRole('link', { name: 'doc' }));
    await screen.findByRole('menu');
    const labels = screen.getAllByRole('menuitem').concat(screen.queryAllByRole('menuitemcheckbox')).map((e) => e.textContent);
    expect(labels).toEqual(expect.arrayContaining(['Open in IDX', 'Open outside', 'Always open example.com in my browser', 'Always open example.com in the built-in browser', 'Copy link']));
    await user.click(screen.getByRole('menuitem', { name: 'Open outside' }));
    expect(pm().openExternal).toHaveBeenCalledWith(PLAIN);
  });
  it('"Always open <site> in my browser" is remembered, shown checked, and can be forgotten from the same menu', async () => {
    const { user } = renderChat(`[doc](${PLAIN})`);
    fireEvent.contextMenu(screen.getByRole('link', { name: 'doc' }));
    await user.click(await screen.findByText('Always open example.com in my browser'));
    expect(usePrefs.getState().linkSites).toEqual({ 'example.com': 'browser' });
    await user.click(screen.getByRole('link', { name: 'doc' }));
    expect(pm().openExternal).toHaveBeenCalledWith(PLAIN);
    expect(pm().browser.newTab).not.toHaveBeenCalled();
    fireEvent.contextMenu(screen.getByRole('link', { name: 'doc' }));
    await user.click(await screen.findByText('Forget my choice for example.com'));
    expect(usePrefs.getState().linkSites).toEqual({});
  });
});

describe('ticket 294 sign-in pages open in the browser by themselves', () => {
  it('goes to the default browser although the setting is Built-in, with a toast that has no query string and a way back', async () => {
    const { user } = renderChat(`[sign in](${SIGN_IN})`);
    await user.click(screen.getByRole('link', { name: 'sign in' }));
    expect(pm().openExternal).toHaveBeenCalledWith(SIGN_IN);
    expect(pm().browser.newTab).not.toHaveBeenCalled();
    const t = toasts()[0]!;
    expect(t.title).toBe('Opened in your browser because this is a sign-in page');
    expect(`${t.title} ${t.description}`).not.toMatch(/SECRET|client_id|state/);
    expect(t.action?.label).toBe('Open in built-in browser instead');
    t.action?.onClick();
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', SIGN_IN);
  });
  it('a remembered choice for that site wins; an ordinary link raises no toast', async () => {
    usePrefs.getState().update({ linkSites: { 'accounts.google.com': 'panel' } });
    const { user } = renderChat(`[sign in](${SIGN_IN}) and [doc](${PLAIN})`);
    await user.click(screen.getByRole('link', { name: 'sign in' }));
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', SIGN_IN);
    await user.click(screen.getByRole('link', { name: 'doc' }));
    expect(toasts()).toEqual([]);
  });
});

describe('ticket 294 Ask each time', () => {
  it('a small chooser; Remember stores the site and the next click skips the question', async () => {
    setMode('ask');
    const { user } = renderChat(`[doc](${PLAIN})`);
    await user.click(screen.getByRole('link', { name: 'doc' }));
    const chooser = await screen.findByTestId('link-chooser');
    expect(chooser.ownerDocument.body.textContent).toContain('https://example.com/docs?…');
    expect(chooser.ownerDocument.body.textContent).not.toContain('SECRET');
    expect(pm().openExternal).not.toHaveBeenCalled();
    await user.click(screen.getByRole('checkbox', { name: 'Remember for example.com' }));
    await user.click(screen.getByRole('button', { name: 'My browser' }));
    expect(pm().openExternal).toHaveBeenCalledWith(PLAIN);
    expect(usePrefs.getState().linkSites).toEqual({ 'example.com': 'browser' });
    await user.click(screen.getByRole('link', { name: 'doc' }));
    expect(pm().openExternal).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('link-chooser')).toBeNull();
  });
  it('without Remember nothing is stored; Esc opens nothing', async () => {
    setMode('ask');
    const { user } = renderChat(`[doc](${PLAIN})`);
    await user.click(screen.getByRole('link', { name: 'doc' }));
    await user.click(await screen.findByRole('button', { name: 'Built-in browser' }));
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', PLAIN);
    expect(usePrefs.getState().linkSites).toEqual({});
    await user.click(screen.getByRole('link', { name: 'doc' }));
    await screen.findByTestId('link-chooser');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('link-chooser')).toBeNull());
    expect(pm().openExternal).not.toHaveBeenCalled();
  });
});

describe('ticket 294 safety, tool output and the palette command', () => {
  it('only http(s) ever leaves; anything else is ignored', () => {
    for (const u of ['file:///etc/passwd', 'javascript:alert(1)', 'vscode://open', 'mailto:a@b.c', 'ftp://x.y/z']) openLink(u, { how: 'browser' });
    expect(pm().openExternal).not.toHaveBeenCalled();
    openLink('https://ok.example/a', { how: 'browser' });
    expect(pm().openExternal).toHaveBeenCalledTimes(1);
  });
  it('with no project to hold a Browser panel, "built-in" falls back to the default browser (as links always did)', () => {
    openLink('https://ok.example/a');
    expect(pm().openExternal).toHaveBeenCalledWith('https://ok.example/a');
  });
  it('web addresses in tool output are links with the same two ways', async () => {
    setMode('panel');
    const { user } = renderWithIdx(<ChatLinksProvider projectId="p1" root="/r"><OutputBlock text={'Serving at https://example.com/app. Done'} /></ChatLinksProvider>);
    const link = screen.getByRole('link', { name: 'https://example.com/app' });
    await user.click(link);
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', 'https://example.com/app');
  });
  it('"Open link in the other browser" re-opens the last link the other way', () => {
    expect(openLastTheOtherWay()).toBe(false);
    openLink('https://ok.example/a', { how: 'browser' });
    expect(lastOpened()).toEqual({ url: 'https://ok.example/a', way: 'browser' });
    const panel = vi.fn(() => true);
    setPanelOpener(panel);
    expect(openLastTheOtherWay()).toBe(true);
    expect(panel).toHaveBeenCalledWith('https://ok.example/a');
    expect(lastOpened()?.way).toBe('panel');
  });
});

describe('ticket 294 the Browser panel', () => {
  const tab = (url: string): BrowserTab => ({
    id: 't1', url, title: 'T', active: true, isLoading: false, canGoBack: false, canGoForward: false,
    favicon: null, zoom: 1, device: null, throttle: 'none', devtools: null, errors: 0, warnings: 0, find: null, poppedWindowId: null, error: null, loadedAt: null,
  });
  const show = (url: string) => {
    let push: (s: BrowserState) => void = () => {};
    vi.mocked(pm().browser.onState).mockImplementation((_p, cb) => { push = cb; return () => {}; });
    const r = renderWithIdx(<BrowserView projectId="p1" />);
    act(() => push({ tabs: [tab(url)], canGoBack: false, canGoForward: false, loading: false, recent: [] }));
    return r;
  };
  beforeEach(() => clearLoginWarnings());
  it('has a visible "Open in my browser" action for the page in front', async () => {
    const { user } = show('https://example.com/a');
    await user.click(screen.getByRole('button', { name: 'More browser actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Open in my browser' }));
    expect(pm().browser.command).toHaveBeenCalledWith('t1', { type: 'openIn', app: 'default' });
  });
  it('warns once, per site, on a page that looks like a sign-in page', () => {
    show('https://example.org/login');
    expect(toasts().map((t) => t.title)).toEqual(['This sign-in page may not work in an embedded browser: open it in your browser']);
    expect(toasts()[0]!.action?.label).toBe('Open in my browser');
  });
  it('does not warn for an ordinary page or for the sign-in page of a local app being built', () => {
    show('https://example.org/docs');
    show('http://localhost:3000/login');
    expect(toasts()).toEqual([]);
  });
  it('right-click on the address offers Open in my browser, Copy address-style choices and "always" for the site', async () => {
    const { user } = show('https://example.org/docs');
    fireEvent.contextMenu(screen.getByRole('textbox', { name: 'Address' }));
    await screen.findByRole('menu');
    expect(screen.queryByText('Open in panel')).toBeNull();
    await user.click(screen.getByText('Always open example.org in my browser'));
    expect(usePrefs.getState().linkSites).toEqual({ 'example.org': 'browser' });
  });
});

describe('ticket 294 terminals', () => {
  it('a plain click follows the setting, ⌘-click the other way', () => {
    setMode('panel');
    const panel = vi.fn(() => true);
    setPanelOpener(panel);
    openTerminalLink('https://example.com/x', false);
    expect(panel).toHaveBeenCalledWith('https://example.com/x');
    expect(pm().openExternal).not.toHaveBeenCalled();
    openTerminalLink('https://example.com/x', true);
    expect(pm().openExternal).toHaveBeenCalledWith('https://example.com/x');
    setMode('browser');
    openTerminalLink('https://example.com/y', true);
    expect(panel).toHaveBeenLastCalledWith('https://example.com/y');
  });
  it('right-click on a terminal link opens the same link entries as every link; elsewhere in a terminal it is the terminal menu (ticket 323), without link entries', async () => {
    const { user } = renderWithIdx(<><div className="xterm"><span data-testid="cell">x</span></div><TerminalLinkMenu /></>);
    setPanelOpener(() => true);
    setHoveredTerminalLink(null);
    expect(fireEvent.contextMenu(screen.getByTestId('cell'))).toBe(false);
    expect(screen.queryByText('Open outside')).toBeNull();
    await user.keyboard('{Escape}');
    setHoveredTerminalLink('https://example.com/t?token=SECRET');
    expect(fireEvent.contextMenu(screen.getByTestId('cell'))).toBe(false);
    await screen.findByRole('menu');
    await user.click(screen.getByText('Open outside'));
    expect(pm().openExternal).toHaveBeenCalledWith('https://example.com/t?token=SECRET');
    setHoveredTerminalLink(null);
  });
  it('a link a sign-in terminal printed goes to the browser, with the way back', () => {
    rememberSignInUrl('https://example.net/odd/path?c=1');
    setPanelOpener(() => true);
    openTerminalLink('https://example.net/odd/path?c=1', false);
    expect(pm().openExternal).toHaveBeenCalledWith('https://example.net/odd/path?c=1');
    expect(toasts()[0]?.title).toBe('Opened in your browser because this is a sign-in page');
  });
});

describe('IDX-1658 sign-in links in chat', () => {
  const DEVICE = 'https://auth.daytona.io/device';
  it('Command-click on a sign-in link inside inline code opens the user browser, never the panel', async () => {
    const panel = vi.fn(() => true);
    setPanelOpener(panel);
    const { user } = renderChat(`Sign in at \`${DEVICE}\``);
    const a = document.querySelector('a[data-web-link]') as HTMLElement;
    await user.keyboard('{Meta>}');
    fireEvent.click(a, { metaKey: true });
    expect(pm().openExternal).toHaveBeenCalledWith(DEVICE);
    expect(panel).not.toHaveBeenCalled();
  });
  it('the hover card offers Open in my browser for it', async () => {
    renderChat(`Sign in at \`${DEVICE}\``);
    const a = document.querySelector('a[data-web-link]') as HTMLElement;
    fireEvent.focus(a);
    expect(await screen.findByRole('button', { name: /Open in my browser/ })).toBeTruthy();
  });
});
