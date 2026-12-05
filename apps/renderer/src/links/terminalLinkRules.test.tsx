import { act, fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatLinksProvider } from '../chat/ChatLinks';
import { oscLinkHandler } from '../terminal/link-handler';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { forgetSignInUrls } from './classify';
import { clearLastOpened, setPanelOpener } from './openLink';
import { openTerminalLink, setHoveredTerminalLink, TerminalLinkTip } from './TerminalLinks';

vi.mock('shiki', () => ({
  createCssVariablesTheme: () => ({ name: 'idx' }),
  codeToHtml: vi.fn(async (code: string) => `<pre class="shiki"><code>${code}</code></pre>`),
}));
const { Markdown } = await import('../chat/Markdown');

const PLAIN = 'https://example.com/docs';
const SIGN_IN = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=1&response_type=code&state=S';
const opened = vi.fn(() => true);
beforeEach(() => {
  usePrefs.getState().update({ ...DEFAULT_PREFS });
  forgetSignInUrls();
  clearLastOpened();
  setPanelOpener(opened);
  opened.mockClear();
});
const renderChat = (text: string) => renderWithIdx(
  <ChatLinksProvider projectId="p1" root="/Users/r/p"><Markdown text={text} /></ChatLinksProvider>, { client: createFakeHost() },
);
const ev = (metaKey: boolean) => ({ metaKey }) as MouseEvent;

describe('ticket 1658 terminal links (OSC 8 handler)', () => {
  it('never asks with a native box; a click goes by the setting (built-in browser), ⌘-click to the user\'s browser', () => {
    const confirm = vi.spyOn(window, 'confirm');
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    const h = oscLinkHandler(openTerminalLink, setHoveredTerminalLink);
    h.activate(ev(false), PLAIN);
    expect(opened).toHaveBeenCalledWith(PLAIN);
    expect(pm().openExternal).not.toHaveBeenCalled();
    h.activate(ev(true), PLAIN);
    expect(pm().openExternal).toHaveBeenCalledWith(PLAIN);
    expect(confirm).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });
  it('a sign-in link always goes to the user\'s browser, and a non-web address is ignored', () => {
    const confirm = vi.spyOn(window, 'confirm');
    const h = oscLinkHandler(openTerminalLink, undefined);
    h.activate(ev(false), SIGN_IN);
    expect(pm().openExternal).toHaveBeenCalledWith(SIGN_IN);
    expect(opened).not.toHaveBeenCalled();
    h.activate(ev(false), 'javascript:alert(1)');
    h.activate(ev(false), 'file:///etc/passwd');
    expect(pm().openExternal).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
  });
  it('"Always open this site in my browser" is honoured', () => {
    usePrefs.getState().update({ linkSites: { 'example.com': 'browser' } });
    oscLinkHandler(openTerminalLink, undefined).activate(ev(false), PLAIN);
    expect(pm().openExternal).toHaveBeenCalledWith(PLAIN);
  });
  it('hover shows the address in the app\'s own tip, with the ⌘-click hint, and hides on leave', () => {
    renderWithIdx(<TerminalLinkTip />);
    const h = oscLinkHandler(openTerminalLink, setHoveredTerminalLink);
    act(() => h.hover(ev(false), PLAIN));
    const tip = document.querySelector('[data-terminal-link-tip]');
    expect(tip?.textContent).toContain(PLAIN);
    expect(tip?.textContent).toContain('⌘-click');
    act(() => h.leave());
    expect(document.querySelector('[data-terminal-link-tip]')).toBeNull();
  });
});

describe('ticket 1658 links in chat', () => {
  it('Command-click on a link inside inline code opens the user\'s browser', async () => {
    renderChat(`See \`${PLAIN}\` now`);
    const a = await screen.findByRole('link', { name: PLAIN });
    fireEvent.click(a.querySelector('code') ?? a, { metaKey: true });
    expect(pm().openExternal).toHaveBeenCalledWith(PLAIN);
    expect(opened).not.toHaveBeenCalled();
  });
  it('the hover card offers "Open in my browser" and the ⌘-click hint, even when a click already goes there', async () => {
    usePrefs.getState().update({ linkMode: 'browser' });
    const { user } = renderChat(`Read ${PLAIN} please`);
    const a = await screen.findByRole('link', { name: PLAIN });
    await user.hover(a);
    const bar = await screen.findByRole('group', { name: 'Link actions' });
    const btn = [...bar.querySelectorAll('button')].find((b) => b.textContent === 'Open in my browser');
    expect(btn).toBeDefined();
    expect(bar.textContent).toContain('⌘-click');
    await user.click(btn!);
    expect(pm().openExternal).toHaveBeenCalledWith(PLAIN);
  });
  it('with the built-in browser as the click, the card offers Open in my browser as its one other way', async () => {
    const { user } = renderChat(`Read ${PLAIN} please`);
    await user.hover(await screen.findByRole('link', { name: PLAIN }));
    const bar = await screen.findByRole('group', { name: 'Link actions' });
    expect([...bar.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Open in my browser', 'Copy link']);
  });
});
