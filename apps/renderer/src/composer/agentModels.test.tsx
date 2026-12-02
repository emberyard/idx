import { MODELS } from '#config';
import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { Composer } from './Composer';
import { openModelTray } from '../test/modelTray';

// ticket 710: these cases check the flat list (Settings > Latest models first: Off); the Latest / More split is latestModels.test.tsx.
beforeEach(() => usePrefs.getState().update({ latestModelsFirst: false }));

/** IDX-532: a brand-new Grok / Cursor chat shows the remembered list at once, says when it is refreshing or old, and says why when it has none. */
const grok = makeProfile({ id: 'gk', label: 'Grok', provider: 'grok', kind: 'grok-default' });
const LIST = [
  { value: 'g-1', displayName: 'Grok One', description: 'The newest' },
  { value: 'g-2', displayName: 'Grok Two', description: 'Fast variant' },
];

type Answer = { models: Array<{ value: string; displayName: string; description?: string }>; source: 'acp' | 'none'; at?: number; stale?: boolean; refreshing?: boolean; detail?: string };
function setup(answers: Answer[] | (() => Answer)) {
  let n = 0;
  const client = createFakeHost({
    // ticket 1573: every agent is a group of the one list; only Grok answers here (another account would repeat its models).
    'account.models': (p: { id: string }) => (p.id !== grok.id ? { models: [], source: 'none' } : typeof answers === 'function' ? answers() : answers[Math.min(n++, answers.length - 1)]!),
    'session.models': () => [],
  });
  const state = {
    activeProjectId: 'p1',
    projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) },
    activeSessionByProject: {},
    sessions: {},
    profiles: [makeProfile({ id: 'personal', label: 'Personal' }), grok],
    draft: { model: null, mode: 'ask' as const, profileId: grok.id },
  };
  return { ...renderWithIdx(<Composer />, { client, state }), client };
}

describe('model menu on a new Grok chat (IDX-532)', () => {
  it('shows the remembered list before any message is sent', async () => {
    const { user } = setup([{ models: LIST, source: 'acp', at: Date.now() }]);
    await openModelTray(user);
    expect(await screen.findByRole('option', { name: /Grok One/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Grok Two/ })).toBeInTheDocument();
    expect(screen.queryByText(MODELS.emptyLabel)).toBeNull();
    expect(screen.queryByText(MODELS.refreshingLabel)).toBeNull();
  });

  it('a list being refreshed says so, then swaps in the new list on its own', async () => {
    // ticket 1266: several parts of the box read the same account; the host keeps saying "refreshing" until its probe is done.
    let done = false;
    const { user } = setup(() => (done
      ? { models: [...LIST, { value: 'g-3', displayName: 'Grok Three' }], source: 'acp', at: Date.now() }
      : { models: LIST, source: 'acp', at: Date.now() - 1000, stale: true, refreshing: true }));
    await openModelTray(user);
    expect(await screen.findByText(MODELS.refreshingLabel)).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Grok One/ })).toBeInTheDocument();
    done = true;
    expect(await screen.findByRole('option', { name: /Grok Three/ }, { timeout: MODELS.refreshPollMs * 4 })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(MODELS.refreshingLabel)).toBeNull(), { timeout: MODELS.refreshPollMs * 4 });
  });

  it('an old list that is not being refreshed carries the stale line with its age', async () => {
    const { user } = setup([{ models: LIST, source: 'acp', at: Date.now() - 3 * 3_600_000, stale: true }]);
    await openModelTray(user);
    expect(await screen.findByText(MODELS.staleLabel('3h ago'))).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Grok One/ })).toBeInTheDocument();
  });

  it('no list because the probe failed: the reason, never "No models listed"', async () => {
    const { user } = setup([{ models: [], source: 'none', detail: 'Run `grok` once in a terminal to sign in' }]);
    await openModelTray(user);
    expect(await screen.findByText('Run `grok` once in a terminal to sign in')).toBeInTheDocument();
    expect(screen.queryByText(MODELS.emptyLabel)).toBeNull();
  });

  it('"No models listed" only when the CLI answered and really lists none', async () => {
    const { user } = setup([{ models: [], source: 'acp' }]);
    await openModelTray(user);
    expect(await screen.findByText(MODELS.emptyLabel)).toBeInTheDocument();
  });
});
