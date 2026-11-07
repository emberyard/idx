import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { CockpitPage } from './CockpitPage';

describe('CockpitPage', () => {
  it('opens on the waiting chat and shows the ask', () => {
    renderWithIdx(<CockpitPage />, {
      state: {
        view: 'cockpit',
        projects: { p1: makeProject({ id: 'p1', name: 'IDX' }) },
        sessions: {
          w: makeSession({ id: 'w', projectId: 'p1', title: 'Allow the migration', status: 'needs_you', kind: 'claude' }),
          g: makeSession({ id: 'g', projectId: 'p1', title: 'Typecheck', status: 'working', kind: 'cursor' }),
        },
        attention: [makeAttention({ sessionId: 'w', projectId: 'p1', summary: 'Writes the new table' })],
      },
    });
    expect(screen.getByRole('tab', { name: /Waiting/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { current: true, name: /Allow the migration/ })).toBeInTheDocument();
    expect(screen.getByText(/Writes the new table/)).toBeInTheDocument();
    expect(screen.getByText('IDX · Claude')).toBeInTheDocument();
    expect(screen.queryByText(/Continue "Allow the migration"/)).not.toBeInTheDocument();
    expect(screen.queryByText('Typecheck')).not.toBeInTheDocument();
  });

  it('shows a live note while a chat is working', async () => {
    const { user } = renderWithIdx(<CockpitPage />, {
      state: {
        view: 'cockpit',
        projects: { p1: makeProject({ id: 'p1', name: 'IDX' }) },
        sessions: { g: makeSession({ id: 'g', projectId: 'p1', title: 'Typecheck', status: 'working', kind: 'claude' }) },
        activity: { g: { kind: 'compacting' } },
      },
    });
    await user.click(screen.getByRole('tab', { name: /Working/ }));
    expect(screen.getByText('Compacting this chat.')).toBeInTheDocument();
    expect(screen.getByRole('button', { current: true, name: /Typecheck/ })).toBeInTheDocument();
  });

  it('moves between waiting chats with J and K', async () => {
    const { user } = renderWithIdx(<CockpitPage />, {
      state: {
        view: 'cockpit',
        projects: { p1: makeProject({ id: 'p1', name: 'IDX' }) },
        sessions: {
          w: makeSession({ id: 'w', projectId: 'p1', title: 'Allow the migration', status: 'needs_you', updatedAt: 2 }),
          q: makeSession({ id: 'q', projectId: 'p1', title: 'Which port', status: 'needs_you', updatedAt: 1 }),
        },
        attention: [
          makeAttention({ sessionId: 'w', projectId: 'p1' }),
          makeAttention({ sessionId: 'q', projectId: 'p1' }),
        ],
      },
    });
    await user.keyboard('j');
    expect(screen.getByRole('button', { current: true, name: /Which port/ })).toBeInTheDocument();
    await user.keyboard('k');
    expect(screen.getByRole('button', { current: true, name: /Allow the migration/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Copy handoff|Next/ })).toBeNull();
    await user.keyboard('j');
    expect(screen.getByRole('button', { current: true, name: /Which port/ })).toBeInTheDocument();
  });

  it('says nothing is waiting when that list is empty', async () => {
    const { user } = renderWithIdx(<CockpitPage />, {
      state: {
        view: 'cockpit',
        projects: { p1: makeProject({ id: 'p1', name: 'IDX' }) },
        sessions: { g: makeSession({ id: 'g', projectId: 'p1', title: 'Typecheck', status: 'working' }) },
      },
    });
    await user.click(screen.getByRole('tab', { name: /Waiting/ }));
    expect(screen.getByRole('heading', { name: 'Nothing is waiting.' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show what is still running' }));
    expect(screen.getByRole('button', { current: true, name: /Typecheck/ })).toBeInTheDocument();
  });

  it('starts a chat from an empty board', async () => {
    const { user, store } = renderWithIdx(<CockpitPage />, { state: { view: 'cockpit', sessions: {}, projects: {} } });
    const start = screen.getByRole('button', { name: 'New chat' });
    expect(start.parentElement?.className).toContain('items-start');
    const focus = store.getState().composerFocus;
    await user.click(start);
    expect(store.getState().composerFocus).toBeGreaterThan(focus);
  });

  it('keeps an error reason on the row', () => {
    renderWithIdx(<CockpitPage />, {
      state: {
        view: 'cockpit',
        projects: { p1: makeProject({ id: 'p1', name: 'IDX' }) },
        sessions: {
          w: makeSession({ id: 'w', projectId: 'p1', title: 'Allow the migration', status: 'needs_you', updatedAt: 2 }),
          e: makeSession({ id: 'e', projectId: 'p1', title: 'Lint the tokens', status: 'error', preview: 'The check failed on the colour step.', updatedAt: 1 }),
        },
        attention: [makeAttention({ sessionId: 'w', projectId: 'p1' })],
      },
    });
    expect(screen.getByRole('button', { name: /Lint the tokens/ })).toHaveAccessibleName(/The check failed on the colour step/);
  });

  it('names each lane when All mixes them', async () => {
    const { user } = renderWithIdx(<CockpitPage />, {
      state: {
        view: 'cockpit',
        projects: { p1: makeProject({ id: 'p1', name: 'IDX' }) },
        sessions: {
          w: makeSession({ id: 'w', projectId: 'p1', title: 'Allow the migration', status: 'needs_you' }),
          g: makeSession({ id: 'g', projectId: 'p1', title: 'Typecheck', status: 'working' }),
        },
        attention: [makeAttention({ sessionId: 'w', projectId: 'p1' })],
      },
    });
    await user.click(screen.getByRole('tab', { name: /^All/ }));
    expect(screen.getByText('Waiting', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText('Working', { selector: 'p' })).toBeInTheDocument();
  });
});
