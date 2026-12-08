import { getPreloadMock as pm } from '../test/preloadMock';
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ABOUT, PRODUCT_NAME } from '#config';
import type { MenuCommand } from '../host/preload';
import { renderWithIdx } from '../test/render';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';
import { useGlobalShortcuts } from '../app/useGlobalShortcuts';
import notices from '@idx/desktop/notices';

const ui = <><SettingsNav /><SettingsView /></>;
const openFolds = async (user: { click: (e: Element) => Promise<void> }) => { for (const t of document.querySelectorAll('[data-advanced-toggle][aria-expanded=false]')) await user.click(t); };
const about = { state: { view: 'settings' as const, settingsSection: 'about' as const } };

describe('Settings ▸ About (IDX-33)', () => {
  it('shows the product, version, build and the terms-page wording', async () => {
    const { user } = renderWithIdx(ui, about);
    await openFolds(user);
    expect(screen.getByRole('heading', { name: 'About and updates' })).toBeInTheDocument();
    expect(screen.getByText(PRODUCT_NAME)).toBeInTheDocument();
    expect(screen.getByText('0.1.0-test')).toBeInTheDocument();
    expect(screen.getByTestId('build-id')).toHaveTextContent(new RegExp(`^(${ABOUT.buildLabel} [0-9a-f]{7,}|${ABOUT.devBuildLabel}|${ABOUT.copyBuild})$`));
    expect(screen.getByText(ABOUT.bringYourOwn)).toBeInTheDocument();
    expect(screen.getByText(ABOUT.gemini)).toBeInTheDocument();
    expect(screen.getByText(ABOUT.independence)).toBeInTheDocument();
    expect(ABOUT.independence).toContain('not affiliated with, endorsed by, or sponsored by Anthropic or Google');
  });
  it('opens the site, terms, privacy and the issue tracker', async () => {
    const { user } = renderWithIdx(ui, about);
    await openFolds(user);
    await user.click(screen.getByRole('button', { name: 'Open website' }));
    await user.click(screen.getByRole('button', { name: 'Open terms of use' }));
    await user.click(screen.getByRole('button', { name: 'Open privacy policy' }));
    await user.click(screen.getByRole('button', { name: 'Report an issue' }));
    expect(vi.mocked(pm().openExternal).mock.calls).toEqual([[ABOUT.siteUrl], [ABOUT.termsUrl], [ABOUT.privacyUrl], [ABOUT.issuesUrl]]);
    expect(ABOUT.termsUrl).toBe('https://emberyard.github.io/idx-site/legal/terms/');
    expect(ABOUT.privacyUrl).toBe('https://idx.irahulsoni.com/privacy.html');
  });
  it('IDX-1417: shows the app\'s own MIT licence and copyright, with the full text on demand', async () => {
    const { user } = renderWithIdx(ui, about);
    await openFolds(user);
    expect(screen.getByText('MIT')).toBeInTheDocument();
    const licenceRow = screen.getByText('Licence', { selector: 'span' }).closest('[data-settings-row]') as HTMLElement;
    await user.click(within(licenceRow).getByRole('button', { name: 'More' }));
    expect(screen.getByText(new RegExp(`open source software under the MIT License\\. ${ABOUT.copyright}`))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Licence text' }));
    await waitFor(() => expect(screen.getByTestId('app-licence-text')).toHaveTextContent('MIT License'));
    expect(screen.getByTestId('app-licence-text')).toHaveTextContent('Permission is hereby granted, free of charge');
    expect(screen.getByTestId('app-licence-text')).toHaveTextContent(ABOUT.copyright);
    await user.click(screen.getByRole('button', { name: 'Licence text' })); // the same header closes it
    expect(screen.queryByTestId('app-licence-text')).toBeNull();
  });
  it('opens the Chromium / Node.js notices, and says so when the build has none', async () => {
    const { user } = renderWithIdx(ui, about);
    await openFolds(user);
    await user.click(screen.getByRole('button', { name: 'Open Chromium and Node.js licences' }));
    expect(pm().openRuntimeLicences).toHaveBeenCalledOnce();
    vi.mocked(pm().openRuntimeLicences).mockResolvedValue(false);
    await user.click(screen.getByRole('button', { name: 'Open Chromium and Node.js licences' }));
    const { useToasts } = await import('../ui/Toast');
    await waitFor(() => expect(useToasts.getState().items.map((t) => t.title)).toContain('Chromium and Node.js licences are not included in this build'));
  });
  it('Third-party notices: every package, searchable, licence text on expand, back to About', async () => {
    const { user, store } = renderWithIdx(ui, about);
    await openFolds(user);
    await user.click(screen.getByRole('button', { name: 'View third-party notices' }));
    expect(store.getState()).toMatchObject({ settingsSection: 'about', settingsSub: 'notices' });
    expect(screen.getByRole('heading', { name: 'Third-party notices' })).toBeInTheDocument();
    // The nav keeps About selected while its sub-page is open.
    expect(screen.getByRole('button', { name: 'Data and about' })).toHaveAttribute('aria-current', 'true');
    const list = await screen.findByRole('list', { name: 'Third-party packages' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(notices.packages.length);
    expect(screen.getByText(`${notices.packages.length} packages`)).toBeInTheDocument();

    await user.type(screen.getByRole('searchbox', { name: 'Filter notices' }), 'claude-agent-sdk');
    const rows = within(list).getAllByRole('listitem');
    expect(rows.length).toBeGreaterThanOrEqual(1);
    const sdk = rows.find((r) => within(r).queryByText('@anthropic-ai/claude-agent-sdk'))!;
    expect(within(sdk).getByText('Proprietary')).toBeInTheDocument();
    await user.click(within(sdk).getByText('@anthropic-ai/claude-agent-sdk'));
    expect(within(sdk).getByText(/© Anthropic PBC\. All rights reserved\./)).toBeInTheDocument();
    await user.click(within(sdk).getByRole('button', { name: 'Open source of @anthropic-ai/claude-agent-sdk' }));
    expect(pm().openExternal).toHaveBeenCalledWith('https://github.com/anthropics/claude-agent-sdk-typescript');

    await user.clear(screen.getByRole('searchbox', { name: 'Filter notices' }));
    await user.type(screen.getByRole('searchbox', { name: 'Filter notices' }), 'isc');
    expect(screen.getByText(new RegExp(`of ${notices.packages.length} packages`))).toBeInTheDocument();
    for (const r of within(list).getAllByRole('listitem')) expect(r.textContent?.toLowerCase()).toContain('isc');

    await user.type(screen.getByRole('searchbox', { name: 'Filter notices' }), 'zzzz-nothing');
    expect(screen.getByText('No package matches')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Back to About' }));
    expect(store.getState().settingsSection).toBe('about');
  });
  it('ticket 251: licences are the one fold (chevron first, aria-expanded); Expand all opens every package, Collapse all closes them', async () => {
    const { user } = renderWithIdx(ui, about);
    await openFolds(user);
    await user.click(screen.getByRole('button', { name: 'View third-party notices' }));
    const list = await screen.findByRole('list', { name: 'Third-party packages' });
    const heads = () => within(list).getAllByRole('button', { expanded: false }).filter((b) => b.hasAttribute('aria-expanded'));
    const first = within(list).getAllByRole('listitem')[0]!.querySelector('button[aria-expanded]')!;
    expect(first.firstElementChild).toHaveAttribute('data-fold-chevron');
    expect(list.querySelector('details, summary')).toBeNull();
    expect(heads().length).toBe(notices.packages.length);
    await user.click(screen.getByRole('button', { name: 'Expand all' }));
    await waitFor(() => expect(list.querySelectorAll('button[aria-expanded=true]')).toHaveLength(notices.packages.length));
    await user.click(screen.getByRole('button', { name: 'Collapse all' }));
    await waitFor(() => expect(list.querySelectorAll('button[aria-expanded=true]')).toHaveLength(0));
    // a short list gets no toggle
    await user.type(screen.getByRole('searchbox', { name: 'Filter notices' }), 'claude-agent-sdk');
    expect(screen.queryByRole('button', { name: 'Expand all' })).toBeNull();
  }, 30_000); // every package's licence text renders when all are open
  it('the native app menu ▸ About opens Settings ▸ About', async () => {
    const subs: ((c: MenuCommand) => void)[] = [];
    vi.mocked(pm().onMenuCommand).mockImplementation((cb) => { subs.push(cb); return () => {}; });
    const send = (c: MenuCommand) => { for (const s of subs) s(c); };
    function Keys() { useGlobalShortcuts(); return null; }
    const { store } = renderWithIdx(<Keys />, { state: { view: 'chat' } });
    act(() => send(ABOUT.menuCommand));
    await waitFor(() => expect(store.getState().view).toBe('settings'));
    expect(store.getState().settingsSection).toBe('about');
  });
});

describe('Settings ▸ About updates (IDX-41)', () => {
  it('opening About after an update downloaded offers "Restart to update" straight away', async () => {
    vi.mocked(pm().update.getStatus).mockResolvedValue({ state: 'ready', version: '0.2.0' });
    renderWithIdx(ui, about);
    expect(await screen.findByRole('button', { name: 'Restart to update' })).toBeInTheDocument();
    expect(screen.getByText('Version 0.2.0 is ready.')).toBeInTheDocument();
  });
  it('says "You\'re up to date." after a check finds nothing', async () => {
    let push: (s: { state: 'none' }) => void = () => {};
    vi.mocked(pm().update.onStatus).mockImplementation((cb) => { push = cb; return () => {}; });
    renderWithIdx(ui, about);
    act(() => { push({ state: 'none' }); });
    expect(await screen.findByText("You're up to date.")).toBeInTheDocument();
  });
});
