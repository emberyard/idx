import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { REPLY_CARD } from '#config';
import { makeMessage, makePermission, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Transcript } from './Transcript';

// IDX-1183 (R2-13): a chat that waits on a plain-words reply gets one compact card.
const base = (status: 'needs_you' | 'idle', extra = {}) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
  messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('run the tests')] }), makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: 2, parts: [textPart('I need a go-ahead before I run pnpm test.')] })] },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
  ...extra,
});

describe('IDX-1183 R2-13: Reply to go ahead', () => {
  it('a chat waiting on a reply shows the card; Go ahead sends "Go ahead." to that chat', async () => {
    const { user, client } = renderWithIdx(<Transcript sessionId="s1" />, { state: base('needs_you') });
    expect(screen.getByRole('region', { name: REPLY_CARD.title })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: REPLY_CARD.goAhead }));
    expect(client.calls.find((c) => c.method === 'session.send')?.params).toEqual({ sessionId: 's1', text: REPLY_CARD.goAheadText, attachments: [] });
  });
  it('Not now sends the short refusal', async () => {
    const { user, client } = renderWithIdx(<Transcript sessionId="s1" />, { state: base('needs_you') });
    await user.click(screen.getByRole('button', { name: REPLY_CARD.notNow }));
    expect(client.calls.find((c) => c.method === 'session.send')?.params).toMatchObject({ text: REPLY_CARD.notNowText });
  });
  it('no card on an idle chat, and none when an approval card already asks', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: base('idle') });
    expect(screen.queryByRole('region', { name: REPLY_CARD.title })).toBeNull();
  });
  it('no second card beside a pending approval', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: base('needs_you', { permissions: { s1: [makePermission({ id: 'p9', sessionId: 's1' })] } }) });
    expect(screen.queryByRole('region', { name: REPLY_CARD.title })).toBeNull();
  });
});
