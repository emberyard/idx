import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EDIT_PROMPT } from '#config';
import { SessionRow } from '../sidebar/SessionRow';
import { useIdx } from '../store/context';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { mockMatchMedia } from '../test/media';
import { renderWithIdx } from '../test/render';
import { SessionHeader } from './SessionHeader';
import { Transcript } from './Transcript';

// IDX-1183 R3-03: Edit and resend. The header used to keep the source title (rewind copies it) while the
// selected row showed the new prompt. Real clicks, then the header name equals the open chat's row title.
const source = makeSession({ id: 's1', projectId: 'p1', title: 'hello there', providerSessionId: 'prov', titleSource: 'auto-local' });
const msgs = [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('hello there')] })];

function OpenRow() {
  const session = useIdx((s) => {
    const id = s.activeProjectId ? s.activeSessionByProject[s.activeProjectId] : null;
    return id ? s.sessions[id] : undefined;
  });
  if (!session) return null;
  return <SessionRow session={session} active now={0} onSelect={() => {}} />;
}

describe('IDX-1183 R3-03: header title after Edit and resend', () => {
  it('the header names the open chat, the same title as its sidebar row, and the source chat keeps its name', async () => {
    mockMatchMedia((q) => q.includes('min-width'));
    const fork = makeSession({ id: 's2', projectId: 'p1', title: 'hello there', providerSessionId: 'prov2', titleSource: 'auto-local' });
    const r = renderWithIdx(
      <>
        <SessionHeader />
        <Transcript sessionId="s1" />
        <OpenRow />
      </>,
      {
        state: {
          activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sidebarOpen: true,
          projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
          sessions: { s1: source },
          messages: { s1: msgs },
          messagesLoad: { s1: { status: 'ready' as const, error: null } },
        },
      },
    );
    (r.client.handlers as Record<string, (p: unknown) => unknown>)['session.rewind'] = () => ({
      mode: 'conversation', session: fork, previousSessionId: 's1', prompt: 'hello there', filesRestored: 0,
    });
    (r.client.handlers as Record<string, (p: unknown) => unknown>)['session.send'] = (p) => {
      const sent = p as { sessionId: string; text: string };
      r.client.emit('session.event', {
        sessionId: sent.sessionId, type: 'message',
        message: makeMessage({ id: 'u2', sessionId: sent.sessionId, role: 'user', ts: 2, parts: [textPart(sent.text)] }),
      });
      return { id: 'out' };
    };
    (r.client.handlers as Record<string, (p: unknown) => unknown>)['session.rename'] = (p) => {
      const body = p as { sessionId: string; title: string };
      return { ...fork, id: body.sessionId, title: body.title, titleSource: 'user' };
    };
    await r.user.click(screen.getByTestId('prompt-menu'));
    await r.user.click(screen.getByRole('menuitem', { name: EDIT_PROMPT.edit }));
    await r.user.clear(screen.getByRole('textbox', { name: EDIT_PROMPT.label }));
    await r.user.type(screen.getByRole('textbox', { name: EDIT_PROMPT.label }), 'hello there again{Enter}');
    await waitFor(() => expect(r.store.getState().activeSessionByProject.p1).toBe('s2'));
    const open = r.store.getState().sessions.s2!;
    const rowTitle = document.querySelector('[data-row-title]')?.textContent;
    const header = screen.getByRole('button', { name: /^Rename chat:/ });
    expect(header).toHaveAccessibleName(`Rename chat: ${rowTitle}`);
    expect(header).toHaveAccessibleName('Rename chat: hello there again');
    expect(open.title).toBe('hello there again');
    expect(r.store.getState().sessions.s1?.title).toBe('hello there');
  });

  it('a wide window keeps the stored title in the header', () => {
    mockMatchMedia(() => true);
    renderWithIdx(<SessionHeader />, {
      state: {
        activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
        projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
        sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Running now', titleSource: 'auto-local' }) },
        messages: { s1: [makeMessage({ id: 'u', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('Earlier note 1: the quiet column')] })] },
      },
    });
    expect(screen.getByRole('button', { name: /Rename chat:/ })).toHaveAccessibleName('Rename chat: Running now');
  });
});
