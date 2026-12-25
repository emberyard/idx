import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { installResizeObserver } from '../test/resizeObserver';
import { ChatInfo } from './ChatInfoView';
import { resetInfoTab } from './infoTab';
import { EMPTY_TABS_RULE } from './infoTab';
EMPTY_TABS_RULE.on = false; // ticket 2006: these tests are about the tabs themselves

/** ticket 1805: the Details tabs never end in a cut word; the ones that do not fit fold into More. */
let ro: ReturnType<typeof installResizeObserver>;
beforeEach(() => { try { localStorage.clear(); } catch { /* none */ } resetInfoTab(); ro = installResizeObserver(); });
afterEach(() => ro.restore());

const state = { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', name: 'Repo', path: '/r' }) }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) }, activeSessionByProject: { p1: 's1' } };

describe('ticket 1805: Details tabs fold into More', () => {
  it('a narrow panel shows fewer tabs and a More menu that holds the rest', async () => {
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { state });
    ro.resizeAll(180, (el) => el.hasAttribute('data-info-strip'));
    const strip = document.querySelector('[data-info-strip]') as HTMLElement;
    const shown = within(strip).getAllByRole('tab').length;
    expect(shown).toBeLessThan(5);
    const more = within(strip).getByRole('button', { name: 'More tabs' });
    await user.click(more);
    // the strip settles to its final count once the More button is measured, so count the tabs again
    expect(screen.getAllByRole('menuitem').length + strip.querySelectorAll('[role="tab"]').length).toBe(5);
  });
  it('a wide panel shows every tab and no More', () => {
    renderWithIdx(<ChatInfo sessionId="s1" />, { state });
    ro.resizeAll(900, (el) => el.hasAttribute('data-info-strip'));
    expect(document.querySelector('[data-info-more]')).toBeNull();
  });
});
