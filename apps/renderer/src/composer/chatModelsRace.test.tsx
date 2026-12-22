import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useChatModels } from './models';

/** Shows whatever list the store is holding, which is what the model menu reads. */
function Probe() {
  const { models } = useChatModels();
  return <div data-testid="models">{models.map((m) => m.value).join(',')}</div>;
}

const row = (value: string): ModelInfo => ({ value, displayName: value });

describe('useChatModels', () => {
  it('a slower list for the previous chat of the same account does not replace the chat you switched to', async () => {
    const gates = new Map<string, (rows: ModelInfo[]) => void>();
    const client = createFakeHost({
      'account.models': async () => ({ models: [], source: 'acp' }),
      'session.models': (p) => new Promise<ModelInfo[]>((resolve) => { gates.set(p.sessionId ?? '', resolve); }),
    });
    const profile = makeProfile({ id: 'personal', label: 'Personal' });
    const { store } = renderWithIdx(<Probe />, {
      client,
      state: {
        activeProjectId: 'p1',
        projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) },
        activeSessionByProject: { p1: 's1' },
        profiles: [profile],
        sessions: {
          s1: makeSession({ id: 's1', projectId: 'p1', profileId: profile.id, title: 'One' }),
          s2: makeSession({ id: 's2', projectId: 'p1', profileId: profile.id, title: 'Two' }),
        },
      },
    });
    await waitFor(() => expect(gates.has('s1')).toBe(true));
    act(() => store.setState({ activeSessionByProject: { p1: 's2' } }));
    await waitFor(() => expect(gates.has('s2')).toBe(true));
    await act(async () => { gates.get('s2')!([row('model-b')]); });
    await waitFor(() => expect(screen.getByTestId('models')).toHaveTextContent('model-b'));
    await act(async () => { gates.get('s1')!([row('model-a')]); });
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByTestId('models')).toHaveTextContent('model-b');
    expect(store.getState().models.map((m) => m.value)).toEqual(['model-b']);
  });

  it('ticket 1872: a column keeps its own list when another account\'s composer loads into the shared store', async () => {
    const client = createFakeHost({ 'account.models': async () => ({ models: [row('claude-model')], source: 'acp' }) });
    const profile = makeProfile({ id: 'personal', label: 'Personal' });
    const { store } = renderWithIdx(<Probe />, {
      client,
      state: {
        activeProjectId: 'p1',
        projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) },
        activeSessionByProject: { p1: 's1' },
        profiles: [profile],
        sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: profile.id, title: 'One' }) },
      },
    });
    await waitFor(() => expect(screen.getByTestId('models')).toHaveTextContent('claude-model'));
    // another chat column (a different agent) loads its account's list
    act(() => store.setState({ modelsAccount: 'gemini', models: [row('auto')] }));
    expect(screen.getByTestId('models').textContent).toBe('claude-model');
  });
});
