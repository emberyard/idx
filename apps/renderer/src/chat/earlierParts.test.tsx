import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CHAT_FORK, MODEL_SWITCHER } from '#config';
import { CHAT_SURFACE } from '@idx/protocol/config-chatstd';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { HANDOVER } from '@idx/protocol/config-handover';
import { withModels } from '../composer/switcher/carry';
import { ancestorsOf, earlierLegs } from './EarlierParts';
import { Transcript } from './Transcript';

/** ticket 1266: a chat that went on in other agents reads as one conversation; the carried text never shows as a message. */
const P = CHAT_FORK.copy.pack;
const packFrom = (cli: string, parentId: string, from: string, to: { cli: string; model: string }) =>
  withModels(`${P.heading(cli, 'Hi', parentId)}\n${P.noTranscript}\n\n## ${P.turns}\n${P.me}: hello there\n${P.reply}: Hello! How can I help?\n\n${P.next}`, from, to);
const PROJECT = '11111111-1111-4111-8111-111111111111';
const msg = (id: string, sessionId: string, role: 'user' | 'assistant', text: string, ts: number) => makeMessage({ id, sessionId, role, parts: [textPart(text)], ts });

function setup() {
  const a = makeSession({ id: 'a', projectId: PROJECT, kind: 'gemini', profileId: 'g', title: 'Hi', archived: true } as never);
  const b = makeSession({ id: 'b', projectId: PROJECT, kind: 'grok', profileId: 'x', title: 'Hi', archived: true } as never);
  const c = makeSession({ id: 'c', projectId: PROJECT, kind: 'claude', profileId: 'c', title: 'Hi' });
  const messages = {
    a: [msg('a1', 'a', 'user', 'hello there', 1), msg('a2', 'a', 'assistant', '**Hello!** How can I help?\n\n| Q | A |\n|---|---|\n| x | y |', 2)],
    b: [msg('b1', 'b', 'user', `${packFrom('Gemini', 'a', 'Gemini 3.8 Flash', { cli: 'Grok', model: 'Grok 4.7' })}\nwhat next`, 3), msg('b2', 'b', 'assistant', 'Nothing yet.', 4)],
    c: [msg('c1', 'c', 'user', `${packFrom('Grok', 'b', 'Grok 4.7', { cli: 'Claude', model: 'Sonnet 5.5' })}\nhi`, 5), msg('c2', 'c', 'assistant', 'Hi.', 6)],
  };
  const host = createFakeHost({ 'session.messages': (p: { sessionId: string }) => ({ messages: messages[p.sessionId as keyof typeof messages] ?? [], pendingPermissions: [] }) });
  return renderWithIdx(<Transcript sessionId="c" />, { client: host, state: {
    activeProjectId: PROJECT, projects: { [PROJECT]: makeProject({ id: PROJECT }) }, sessions: { a, b, c }, activeSessionByProject: { [PROJECT]: 'c' },
    messages, messagesLoad: { a: { status: 'ready', error: null }, b: { status: 'ready', error: null }, c: { status: 'ready', error: null } },
  } as never });
}

describe('one conversation across hand-overs', () => {
  it('the earlier chats’ own messages show above, each hand-over is one line, and the carried text never shows', async () => {
    const { store, user } = setup();
    expect(ancestorsOf(store.getState(), 'c')).toEqual(['a', 'b']);
    expect(await screen.findByText('hello there')).toBeInTheDocument();
    // The earlier reply is rendered as it was (formatted), not quoted text.
    await waitFor(() => expect(document.querySelector('[data-earlier-chat="a"] strong')).toHaveTextContent('Hello!'));
    expect(document.querySelector('[data-earlier-chat="a"] table')).not.toBeNull();
    const lines = [...document.querySelectorAll('[data-continued]')].map((e) => e.getAttribute('data-continued'));
    expect(lines).toEqual([CHAT_SURFACE.switched('Grok 4.7'), CHAT_SURFACE.switched('Sonnet 5.5')]);
    expect(screen.getByText('what next')).toBeInTheDocument();
    expect(screen.getAllByText('hi').length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/Context only|Last replies, word for word|Next:/);
    expect(screen.queryByText(/No messages yet/)).toBeNull();
    await user.click(screen.getByRole('button', { name: CHAT_SURFACE.switched('Grok 4.7') }));
    expect(await screen.findByText(MODEL_SWITCHER.copy.marker.open)).toBeInTheDocument();
    const pack = document.querySelector('[data-carried-pack]')?.textContent ?? '';
    expect(pack).toContain(HANDOVER.copy.given.asked('hello there'));
    expect(pack).toContain(HANDOVER.copy.given.replied('Hello! How can I help?'));
    expect(pack).toContain(HANDOVER.copy.given.exchanges(1));
    expect(pack).not.toMatch(/Context only|Next:/);
    for (const phrase of [['Handed over', 'from'].join(' '), ['exchange', 'carried'].join(' '), ['exchanges', 'carried'].join(' ')]) {
      expect(pack).not.toContain(phrase);
    }
    expect(screen.queryByText(/from “Hi” in Gemini/)).toBeNull();
  });

  it('Details names each leg by its agent and model, oldest first', () => {
    const { store } = setup();
    expect(earlierLegs(store.getState(), 'c')).toEqual([
      { sessionId: 'a', cli: 'Gemini', model: 'Gemini 3.8 Flash' },
      { sessionId: 'b', cli: 'Grok', model: 'Grok 4.7' },
    ]);
  });
});
