import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CHAT_LINK } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { LinkedChatsChip } from './LinkedChats';
import { Transcript } from './Transcript';

const peer = (sessionId: string, title: string, at = Date.now() - 3_600_000) => ({ sessionId, title, kind: 'claude', at });
const PROJECT = '11111111-1111-4111-8111-111111111111';
const forks = (value: { parent: ReturnType<typeof peer> | null; children: Array<ReturnType<typeof peer>> }) => createFakeHost({ 'context.forks': () => value });

describe('ticket 1816: the Linked chip in the chat header', () => {
  it('shows "Linked N" (parent + children) when the chat has links', async () => {
    renderWithIdx(<LinkedChatsChip sessionId="mid" />, { client: forks({ parent: peer('old', 'Plan the release'), children: [peer('k1', 'Part 1'), peer('k2', 'Part 2')] }) });
    const chip = await screen.findByTestId('linked-chip');
    expect(chip.textContent).toContain(CHAT_LINK.copy.chip(3));
  });

  it('shows nothing for a chat with no link', async () => {
    const host = forks({ parent: null, children: [] });
    renderWithIdx(<LinkedChatsChip sessionId="x" />, { client: host });
    await waitFor(() => expect(host.calls.filter((c) => c.method === 'context.forks')).toHaveLength(1));
    expect(screen.queryByTestId('linked-chip')).toBeNull();
  });

  it('its menu lists the parent under "Came from" and every child under "Continued in"', async () => {
    const { user } = renderWithIdx(<LinkedChatsChip sessionId="mid" />, { client: forks({ parent: peer('old', 'Plan the release'), children: [peer('k1', 'Part 1'), peer('k2', 'Part 2'), peer('k3', 'Part 3'), peer('k4', 'Part 4')] }) });
    await user.click(await screen.findByTestId('linked-chip'));
    expect(await screen.findByText(CHAT_LINK.copy.cameFrom)).toBeInTheDocument();
    expect(screen.getByText(CHAT_LINK.copy.continuedInHeading)).toBeInTheDocument();
    for (const t of ['Plan the release', 'Part 1', 'Part 2', 'Part 3', 'Part 4']) expect(screen.getByRole('menuitem', { name: new RegExp(t) })).toBeInTheDocument();
  });
});

describe('ticket 1816: the conversation no longer carries the Continued lines', () => {
  it('a linked chat draws no data-continued line in its transcript', async () => {
    const s = makeSession({ id: 'c', projectId: PROJECT, kind: 'claude', profileId: 'c', title: 'Hi' });
    const messages = { c: [makeMessage({ id: 'c1', sessionId: 'c', role: 'user', parts: [textPart('hello')], ts: 1 }), makeMessage({ id: 'c2', sessionId: 'c', role: 'assistant', parts: [textPart('Hi.')], ts: 2 })] };
    const host = createFakeHost({ 'context.forks': () => ({ parent: peer('old', 'Plan the release'), children: [peer('k1', 'Part 1')] }), 'session.messages': () => ({ messages: messages.c, pendingPermissions: [] }) });
    renderWithIdx(<Transcript sessionId="c" />, { client: host, state: {
      activeProjectId: PROJECT, projects: { [PROJECT]: makeProject({ id: PROJECT }) }, sessions: { c: s }, activeSessionByProject: { [PROJECT]: 'c' },
      messages, messagesLoad: { c: { status: 'ready', error: null } },
    } as never });
    expect(await screen.findByText('Hi.')).toBeInTheDocument();
    expect(document.querySelector('[data-continued]')).toBeNull();
    expect(screen.queryByText('Plan the release')).toBeNull();
  });
});
