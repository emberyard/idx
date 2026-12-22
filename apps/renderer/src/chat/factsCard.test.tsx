import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { FactsCard } from './FactsCard';

/** ticket 1877: the summary card. */
const git = { repo: true, branch: 'fix/total', dirty: 8, ahead: 0, behind: 0 };
const render = (status: 'idle' | 'working', beside = true) => {
  const session = makeSession({ id: 's1', projectId: 'p1', status });
  const client = createFakeHost({ 'git.status': () => git as never });
  return renderWithIdx(<FactsCard sessionId="s1" beside={beside} />, {
    client,
    state: {
      activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, profiles: [makeProfile({ id: 'personal' })], sessions: { s1: session },
      projectCards: { p1: { git: true, branch: 'fix/total' } as never },
      messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('go')] })] },
    },
  });
};

describe('the summary card', () => {
  it('has its own name, and its controls are named buttons', () => {
    render('idle');
    expect(screen.getByRole('complementary', { name: CALM_SCREEN.copy.card })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: CALM_SCREEN.copy.hide })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: CALM_SCREEN.copy.startFresh })).toBeInTheDocument();
    expect(document.activeElement).toBe(document.body);
  });
  it('shows the changed-file count while the chat works', async () => {
    render('working');
    expect(await screen.findByText(CALM_SCREEN.copy.changedFiles(8))).toBeInTheDocument();
  });
  it('folds to one button in a narrow window', async () => {
    const { user } = render('idle', false);
    const line = screen.getByRole('button', { name: CALM_SCREEN.copy.show });
    expect(line).toHaveAttribute('aria-expanded', 'false');
    await user.click(line);
    expect(screen.getByRole('button', { name: CALM_SCREEN.copy.startFresh })).toBeInTheDocument();
  });
});
