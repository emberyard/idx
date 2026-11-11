import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIME_LEDGER, USAGE_BAR, USAGE_PAGE } from '#config';
import type { LabRow } from '@idx/protocol/schemas';
import { useAccountMeta } from '../accounts/meta';
import { CommandPalette } from '../palette/CommandPalette';
import { useLabsStore } from '../store/labs';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { UsageBar } from '../usage/UsageBar';
import { setUsagePanelOpen } from '../usage/usagePanel';
import { ActivityPage } from './ActivityPage';
import { createActions } from '../store/actions';
import { createIdxStore } from '../store/store';

/**
 * ticket 1165 (wave 4, lane L3): every old way into Settings > Usage, the Activity panel and the time view lands on the right part of Activity.
 * The id table itself is tested in settings/routes.test.tsx; this file covers the palette, the footer popover, the page's own scroll to Time, and the
 * old footer button. Each `it` is one old route.
 */
const NOW = Date.now();
const labRow = (): LabRow => ({ id: USAGE_BAR.labId, name: 'Usage bar', what: 'w', writes: 'Nothing.', since: '0.1.60', ships: 'off', limited: { kind: 'projects' }, state: 'on', projects: [], cap: null });
const box = () => screen.getByRole('textbox', { name: 'Search projects, chats and commands' });

beforeEach(() => {
  window.localStorage.clear();
  usePrefs.setState(sanitizePrefs({}));
  setUsagePanelOpen(false);
  useAccountMeta.setState({ loaded: true, details: {}, usage: { personal: { accountId: 'personal', updatedAt: NOW - 60_000, windows: [{ id: 'seven_day', percent: 40, resetsAt: NOW + 3 * 24 * 3_600_000 }] } } });
});
afterEach(() => { useAccountMeta.setState({ details: {}, usage: {}, loaded: false }); useLabsStore.setState({ snapshot: null, load: 'loading' }); setUsagePanelOpen(false); });

describe('old routes land on Activity (ticket 1165)', () => {
  it('⌘K "Activity" opens Activity', async () => {
    const { user, store } = renderWithIdx(<CommandPalette />, { state: { paletteOpen: true } });
    await user.type(box(), 'activity');
    await user.click((await screen.findAllByRole('option', { name: /^Activity/ }))[0]!);
    expect(store.getState()).toMatchObject({ view: 'activity', paletteOpen: false });
  });
  it('⌘K "Usage" (the old Settings > Usage command) opens Activity', async () => {
    const { user, store } = renderWithIdx(<CommandPalette />, { state: { paletteOpen: true } });
    await user.type(box(), USAGE_PAGE.copy.paletteCommand);
    await user.click(await screen.findByRole('option', { name: new RegExp(USAGE_PAGE.copy.paletteCommand) }));
    expect(store.getState()).toMatchObject({ view: 'activity', activityRegion: null });
  });
  it('⌘K "Time ledger" opens Activity with the Time region asked for', async () => {
    const { user, store } = renderWithIdx(<CommandPalette />, { state: { paletteOpen: true } });
    await user.type(box(), TIME_LEDGER.copy.paletteCommand);
    await user.click(await screen.findByRole('option', { name: new RegExp(TIME_LEDGER.copy.paletteCommand) }));
    expect(store.getState()).toMatchObject({ view: 'activity', activityRegion: 'time' });
  });
  it('the footer popover\'s "Open Activity" row (and the old "See tokens used" link) open Activity', async () => {
    useLabsStore.setState({ snapshot: { features: [labRow()] }, load: 'ready' });
    const profiles = [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' })];
    const { user, store } = renderWithIdx(<UsageBar place="sidebar" />, { state: { profiles, view: 'chat' } });
    await user.click(await screen.findByRole('button', { name: new RegExp(USAGE_BAR.copy.open) }));
    await user.click(await screen.findByTestId('usage-bar-open-activity'));
    expect(store.getState().view).toBe('activity');
  });
  it('Activity opened for the Time region scrolls it into view', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    renderWithIdx(<ActivityPage />, { client: createFakeHost({ 'usage.status': () => ({ enabled: true, rows: 0, since: null }), 'usage.activity': () => { throw new Error('none'); } }), state: { view: 'activity', activityRegion: 'time' } });
    await waitFor(() => expect(scroll).toHaveBeenCalled());
    expect((scroll.mock.contexts.at(-1) as HTMLElement).dataset.testid).toBe('activity-time');
  });
});

/** IDX-1183: the old links from the Settings footer area and from Diagnostics ('usage', 'time') are tested end to end: the store lands on Activity with the right region, and the page then shows that region. */
describe('old Settings links land on the right part of Activity (IDX-1183)', () => {
  const quiet = () => createFakeHost({ 'usage.status': () => ({ enabled: true, rows: 0, since: null }), 'usage.activity': () => { throw new Error('none'); } });
  for (const from of ['general', 'diagnostics'] as const) {
    it(`from Settings > ${from}: "usage" opens Activity at the top (Limits first), "time" opens Activity at the Time region`, async () => {
      for (const [id, region] of [['usage', null], ['time', 'time']] as const) {
        const store = createIdxStore('w1', { view: 'settings', settingsSection: from, boot: { status: 'ready', error: null } });
        const actions = createActions(quiet(), store);
        actions.openSettings(id);
        expect(store.getState(), id).toMatchObject({ view: 'activity', activityRegion: region });
        const scroll = vi.fn();
        Element.prototype.scrollIntoView = scroll;
        const { unmount } = renderWithIdx(<ActivityPage />, { client: quiet(), state: { view: 'activity', activityRegion: region } });
        expect(await screen.findByTestId('activity-limits')).toBeInTheDocument();
        if (region === 'time') {
          await waitFor(() => expect(scroll).toHaveBeenCalled());
          expect((scroll.mock.contexts.at(-1) as HTMLElement).dataset.testid).toBe('activity-time');
        } else {
          expect(scroll).not.toHaveBeenCalled();
        }
        unmount();
      }
    });
  }
});
