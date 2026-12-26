import { MODEL_SWITCHER } from '#config';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ModelInfo } from '../../host/rpc';
import { createFakeHost } from '../../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../../test/fixtures';
import { renderWithIdx } from '../../test/render';
import { sanitizePrefs, usePrefs } from '../../theme/prefs';
import { Composer } from '../Composer';
import { migratedStars, toggledStars } from './stars';
import { MODEL_WORD } from '../../test/modelTray';

/** Ticket 1698: a star belongs to its CLI. Invented model names. */
const C = MODEL_SWITCHER.copy;
const m = (value: string, displayName: string): ModelInfo => ({ value, displayName } as ModelInfo);
const CLAUDE = [m('opus', 'Fam A 5.5'), m('haiku', 'Fam H 5.5'), m('sonnet', 'Fam S 5.5')];
const OC = [m('orbit/orb-1', 'Orbit/Orb 1'), m('orbit/orb-2', 'Orbit/Orb 2'), m('haiku', 'Orbit/Haiku twin')];
const LISTS: Record<string, ModelInfo[]> = { personal: CLAUDE, oc: OC };
let chatAccount = 'personal';
const profiles = [
  makeProfile({ id: 'personal', label: 'Personal' }),
  makeProfile({ id: 'oc', label: 'OpenCode', provider: 'opencode' as never, kind: 'opencode-default' as never }),
];
const host = () => createFakeHost({
  'account.models': (p: { id: string }) => ({ models: LISTS[p.id] ?? [], source: 'cli' }),
  'session.models': () => LISTS[chatAccount] ?? CLAUDE,
} as never);
const base = { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) }, profiles };
const startedOn = (profileId: string, model: string) => (chatAccount = profileId, { ...base, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model, profileId, kind: (profileId === 'oc' ? 'opencode' : 'claude') as never }) } }) as never;
const draftOn = (profileId: string, model: string) => (chatAccount = profileId, { ...base, activeSessionByProject: { p1: null }, draft: { model, mode: 'ask' as const, profileId } }) as never;
const openTray = async (user: { click: (e: Element) => Promise<void> }) => { await user.click(await screen.findByRole('button', { name: MODEL_WORD })); return screen.findByRole('dialog', { name: C.label }); };
const names = (tray: HTMLElement, group: string) => within(within(tray).getByRole('group', { name: group })).getAllByRole('option').map((o) => o.textContent ?? '');

beforeEach(() => { usePrefs.setState(sanitizePrefs({})); chatAccount = 'personal'; });

describe('stars per CLI (pure)', () => {
  it('starring the same model id in two CLIs is two separate stars, and unstarring one leaves the other', () => {
    const a = toggledStars({}, 'claude', 'haiku');
    const b = toggledStars(a, 'opencode', 'haiku');
    expect(b).toEqual({ claude: ['haiku'], opencode: ['haiku'] });
    expect(toggledStars(b, 'claude', 'haiku')).toEqual({ opencode: ['haiku'] });
  });
});

describe('stars per CLI (picker)', () => {
  it('the Favourites block of an OpenCode chat lists only OpenCode stars', async () => {
    usePrefs.setState(sanitizePrefs({ starredModels: { claude: ['opus', 'sonnet'], opencode: ['orbit/orb-2'] } }));
    const { user } = renderWithIdx(<Composer />, { client: host(), state: startedOn('oc', 'orbit/orb-1') });
    const tray = await openTray(user);
    await waitFor(() => expect(within(tray).getByRole('group', { name: 'Favourites' })).toBeInTheDocument());
    expect(names(tray, 'Favourites')).toEqual([expect.stringMatching(/^Orbit\/Orb 2|^Orb 2/)]);
    expect(within(tray).queryByText(/Fam A 5\.5/)).toBeNull();
  });

  it('a draft shows the stars of the CLI on the chip; a Claude chat does not show OpenCode stars', async () => {
    usePrefs.setState(sanitizePrefs({ starredModels: { claude: ['sonnet'], opencode: ['orbit/orb-2'] } }));
    const { user } = renderWithIdx(<Composer />, { client: host(), state: draftOn('personal', 'opus') });
    const tray = await openTray(user);
    await waitFor(() => expect(within(tray).getByRole('group', { name: 'Favourites' })).toBeInTheDocument());
    expect(names(tray, 'Favourites')).toEqual([expect.stringMatching(/^Fam S 5\.5/)]);
  });

  it('the old flat list moves once to the CLI that lists each id; an unknown id is kept', async () => {
    usePrefs.setState(sanitizePrefs({ pinnedModels: ['sonnet', 'orbit/orb-2', 'gone-model'] }));
    const { user } = renderWithIdx(<Composer />, { client: host(), state: startedOn('oc', 'orbit/orb-1') });
    await openTray(user);
    await waitFor(() => expect(usePrefs.getState().starredModels).toEqual({ claude: ['sonnet'], opencode: ['orbit/orb-2'] }));
    expect(usePrefs.getState().pinnedModels).toEqual(['gone-model']);
  });
});

describe('migratedStars', () => {
  it('returns null when the old list is empty', () => { expect(migratedStars([], {}, [], new Map())).toBeNull(); });
});
