import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NEW_CHAT_TERMINAL_LINK, appIdentity, nightlyStatusLine } from '#config';
import { getPreloadMock } from '../test/preloadMock';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { NewChatHero } from './NewChatHero';

const claude = makeProfile();
const project = makeProject({ id: 'p1', kind: 'repo' });
const draftState = { profiles: [claude], draft: { model: null, mode: 'ask' as const, profileId: claude.id }, activeProjectId: 'p1', windowProjectIds: ['p1'], projects: { p1: project } };

describe('IDX-790 D17: the empty chat keeps the terminal action in a menu, not as a link', () => {
  it('does not print the start link; the menu item does', async () => {
    const { user } = renderWithIdx(<NewChatHero project={project} />, { state: draftState });
    expect(screen.queryByRole('button', { name: NEW_CHAT_TERMINAL_LINK.copy.start })).toBeNull();
    await user.click(screen.getByRole('button', { name: NEW_CHAT_TERMINAL_LINK.menu }));
    expect(await screen.findByRole('menuitem', { name: NEW_CHAT_TERMINAL_LINK.copy.start })).toBeInTheDocument();
  });

  it('a nightly build says the chats are in their own folder (IDX-1113)', () => {
    const preload = getPreloadMock();
    const prev = preload.productName;
    preload.productName = appIdentity('nightly').productName;
    try {
      renderWithIdx(<NewChatHero project={project} />, { state: draftState });
      expect(screen.getByTestId('nightly-empty-line').textContent).toBe(nightlyStatusLine());
      expect(screen.getByTestId('nightly-empty-line').textContent).toContain(appIdentity('dev').dataDirName);
    } finally {
      preload.productName = prev;
    }
  });

  it('hides the folder line once the project already has another chat (IDX-1113)', () => {
    const preload = getPreloadMock();
    const prev = preload.productName;
    preload.productName = appIdentity('nightly').productName;
    const older = makeSession({ id: 's-older', projectId: 'p1' });
    const current = makeSession({ id: 's-current', projectId: 'p1' });
    try {
      renderWithIdx(<NewChatHero project={project} />, { state: { ...draftState, sessions: { older, current } } });
      expect(screen.queryByTestId('nightly-empty-line')).toBeNull();
    } finally {
      preload.productName = prev;
    }
  });

  it('a blank existing Claude chat offers Open in that same menu', async () => {
    const s = makeSession({ id: 's2', projectId: 'p1' });
    const { user } = renderWithIdx(<NewChatHero project={project} />, { state: { ...draftState, sessions: { s2: s }, activeSessionByProject: { p1: 's2' } } });
    expect(screen.queryByRole('button', { name: NEW_CHAT_TERMINAL_LINK.copy.open })).toBeNull();
    await user.click(screen.getByRole('button', { name: NEW_CHAT_TERMINAL_LINK.menu }));
    expect(await screen.findByRole('menuitem', { name: NEW_CHAT_TERMINAL_LINK.copy.open })).toBeInTheDocument();
  });
});
