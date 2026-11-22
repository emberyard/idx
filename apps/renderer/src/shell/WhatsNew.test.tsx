import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CHANGELOG, WHATS_NEW, changelogEntry } from '#config';
import { getPreloadMock } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { useToasts, ToastViewport } from '../ui';
import { entryDay, WhatsNewCard, WhatsNewList, whatsNewToShow } from './WhatsNew';

describe('IDX-331: when the What\'s new card shows', () => {
  const v = CHANGELOG[1]!.version;
  it('once per version: not on the same version again, not for a version without an entry', () => {
    expect(whatsNewToShow(v, v)).toBeNull();
    expect(whatsNewToShow('9.9.9', '0.1.0')).toBeNull();
    expect(whatsNewToShow(v, '0.1.0')?.version).toBe(v);
    expect(whatsNewToShow(v, null)).toBeNull(); // a first install: no version recorded, nothing changed for them
  });
});

describe('IDX-331: the card and the list', () => {
  it('the card is a quiet toast (not a dialog), marks the version told, and does not repeat', () => {
    // the test preload reports version 0.1.0-test: no entry for it, so nothing shows and nothing is stored as a card
    useToasts.setState({ items: [] });
    renderWithIdx(<><WhatsNewCard /><ToastViewport /></>);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(useToasts.getState().items).toHaveLength(0);
    expect(localStorage.getItem('idx.whatsnew.seen')).toBe('0.1.0-test');
  });
  it('after an update the card is a toast with the headlines and a button to the list; it shows once', async () => {
    const p = getPreloadMock();
    Object.assign(p, { appVersion: '0.1.27' });
    localStorage.setItem('idx.whatsnew.seen', '0.1.20');
    useToasts.setState({ items: [] });
    const { user, store } = renderWithIdx(<><WhatsNewCard /><ToastViewport /></>);
    expect(screen.queryByRole('dialog')).toBeNull();
    const item = useToasts.getState().items[0]!;
    expect(item.title).toBe("What's new in IDX 0.1.27");
    expect(item.description).toBe(changelogEntry('0.1.27')!.headlines.join(' '));
    expect(item.placement).toBe('bottom');
    expect(localStorage.getItem('idx.whatsnew.seen')).toBe('0.1.27');
    await user.click(await screen.findByRole('button', { name: "See what's new" }));
    expect(store.getState()).toMatchObject({ view: 'settings', settingsSection: 'about' });
    useToasts.setState({ items: [] });
    renderWithIdx(<WhatsNewCard />); // the next launch
    expect(useToasts.getState().items).toHaveLength(0);
  });
  it('a version is headed by a short day and its number, never an ISO date', () => {
    expect(entryDay('2026-11-12', new Date('2026-11-20T00:00:00'))).toBe('12 Nov');
    expect(entryDay('2025-03-04', new Date('2026-11-20T00:00:00'))).toBe('4 Mar 2025');
    expect(entryDay('later')).toBe('later');
    const newest = CHANGELOG[1]!;
    renderWithIdx(<WhatsNewList version={newest.version} />);
    const head = document.querySelector(`section[data-version="${newest.version}"] h3`)!.textContent!;
    expect(head).toContain(`v${newest.version}`);
    expect(head).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it('the list shows each version up to the running one, newest first, with New / Improved / Fixed', async () => {
    const newest = CHANGELOG[1]!;
    const { user } = renderWithIdx(<WhatsNewList version={newest.version} />);
    // ticket 1327: three versions at rest; the rest open in place from "All release notes".
    expect(document.querySelectorAll('section[data-version]')).toHaveLength(WHATS_NEW.shownFirst);
    const all = screen.getByTestId('whats-new-all');
    expect(all).toHaveAttribute('aria-expanded', 'false');
    await user.click(all);
    expect(all).toHaveAttribute('aria-expanded', 'true');
    const versions = [...document.querySelectorAll('section[data-version]')].map((e) => e.getAttribute('data-version'));
    expect(versions[0]).toBe(newest.version);
    expect(versions.at(-1)).toBe('0.1.0');
    expect(screen.getAllByText('New').length).toBeGreaterThan(5);
    expect(screen.getAllByText('Fixed').length).toBeGreaterThan(1);
    expect(screen.getByText(WHATS_NEW.hint)).toBeInTheDocument();
    expect(screen.queryByText(WHATS_NEW.see)).toBeNull();
    expect(screen.queryByText(WHATS_NEW.behind)).toBeNull();
    // Not tied to one version number: the line ships in whichever release the fragment was built into.
    expect(CHANGELOG.some((e) => e.behind?.includes('A changelog fragment can mark a line as behind the scenes, and the check accepts that mark.'))).toBe(true);
    expect(versions).not.toContain(CHANGELOG[0]!.version); // a build never lists changes it does not have
    expect(changelogEntry('0.1.20')?.headlines[0]).toBeTruthy();
  });
});
