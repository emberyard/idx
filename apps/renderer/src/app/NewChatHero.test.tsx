import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NEW_CHAT_TERMINAL_LINK } from '#config';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { NewChatHero } from './NewChatHero';

const claude = makeProfile();
const project = makeProject({ id: 'p1', kind: 'repo' });
const draftState = { profiles: [claude], draft: { model: null, mode: 'ask' as const, profileId: claude.id }, activeProjectId: 'p1', windowProjectIds: ['p1'], projects: { p1: project } };

describe('IDX-427: the terminal line under the empty-chat title is a link', () => {
  it('is a focusable button with its text as name, underlined, token colour and a focus ring', async () => {
    const { user } = renderWithIdx(<NewChatHero project={project} />, { state: draftState });
    const link = await screen.findByRole('button', { name: NEW_CHAT_TERMINAL_LINK.copy.start });
    expect(link.tagName).toBe('BUTTON');
    expect(link).toHaveAttribute('type', 'button');
    expect(link.className).toMatch(/\bunderline\b/);
    expect(link.className).toMatch(/\btext-foreground\b/);
    expect(link.className).not.toMatch(/text-muted-foreground(?!\/)/);
    expect(link.className).toMatch(/focus-visible:ring-2/);
    await user.tab();
    expect(link).toHaveFocus();
  });

  it('a blank existing Claude chat gets the same link with the "Open" wording', async () => {
    const s = makeSession({ id: 's2', projectId: 'p1' });
    renderWithIdx(<NewChatHero project={project} />, { state: { ...draftState, sessions: { s2: s }, activeSessionByProject: { p1: 's2' } } });
    const link = await screen.findByRole('button', { name: NEW_CHAT_TERMINAL_LINK.copy.open });
    expect(link.className).toMatch(/\bunderline\b/);
  });
});
