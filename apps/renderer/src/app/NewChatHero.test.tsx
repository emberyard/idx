import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NEW_CHAT_TERMINAL_LINK, appIdentity, nightlyStatusLine } from '#config';
import { getPreloadMock } from '../test/preloadMock';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { EmptyCliAction, NewChatHero } from './NewChatHero';

const claude = makeProfile();
const project = makeProject({ id: 'p1', kind: 'repo' });
const draftState = { profiles: [claude], draft: { model: null, mode: 'ask' as const, profileId: claude.id }, activeProjectId: 'p1', windowProjectIds: ['p1'], projects: { p1: project } };

describe('IDX-790 D17 / R2-12: the empty chat keeps the terminal action as an icon button with a tooltip, not a one-item menu', () => {
  it('is one button named by what it does; clicking starts the terminal chat, no menu opens', async () => {
    const { user } = renderWithIdx(<><NewChatHero project={project} /><EmptyCliAction /></>, { state: draftState });
    await user.click(screen.getByRole('button', { name: NEW_CHAT_TERMINAL_LINK.copy.start }));
    expect(screen.queryByRole('menuitem')).toBeNull();
  });

  it('a blank existing Claude chat does not put a menu under the title (Chat | CLI in the header opens the terminal)', () => {
    const s = makeSession({ id: 's2', projectId: 'p1' });
    const { user } = renderWithIdx(<NewChatHero project={project} />, { state: { ...draftState, sessions: { s2: s }, activeSessionByProject: { p1: 's2' } } });
    expect(screen.queryByRole('button', { name: NEW_CHAT_TERMINAL_LINK.copy.open })).toBeNull();
  });
});
