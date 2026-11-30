import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Attention, Message, Permission, Profile, Session } from '@idx/protocol/schemas';
import { ConnContext, hrefOf, parseRoute } from './app';
import type { Connection } from './connection';
import { MessageView } from './parts/Message';
import { PermissionCard } from './parts/PermissionCard';
import { accountFor, agentsOf } from './screens/NewChat';
import { accountFor as coreAccountFor } from '@idx/phone-core';
import { questionsOf, stepTitle } from './steps';
import { NO_SAFETY, applySessionEvent, chatsOf, needsYou, usePhone, type PhoneState } from './store';

const session = (over: Partial<Session> = {}): Session => ({
  id: 's1', projectId: 'p1', profileId: 'personal', kind: 'claude', title: 'Fix login', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1,
  pinned: false, archived: false, ...over,
} as Session);
const msg = (id: string, text: string, role: Message['role'] = 'assistant'): Message => ({ id, sessionId: 's1', role, ts: 1, parts: [{ type: 'text', text }] });
const empty: PhoneState = { conn: 'online', projects: [], sessions: { s1: session() }, attention: [], snoozes: [], profiles: [], chats: {}, safety: NO_SAFETY, results: {}, catchUp: [], loadedAt: 1, loadFailed: null, fromCache: false, lastOnlineAt: 1, waiting: {}, macName: null };

describe('phone store (IDX-624)', () => {
  it('streams text, then replaces it with the delivered message', () => {
    let s: PhoneState = { ...empty, chats: { s1: { messages: [], pending: [], streaming: {}, loaded: true } } };
    s = { ...s, ...applySessionEvent(s, 's1', { type: 'delta', messageId: 'm1', kind: 'text', text: 'Hel' }) };
    s = { ...s, ...applySessionEvent(s, 's1', { type: 'delta', messageId: 'm1', kind: 'text', text: 'lo' }) };
    expect(s.chats.s1?.streaming.m1).toBe('Hello');
    s = { ...s, ...applySessionEvent(s, 's1', { type: 'message', message: msg('m1', 'Hello there') }) };
    expect(s.chats.s1?.streaming).toEqual({});
    expect(s.chats.s1?.messages.map((m) => m.id)).toEqual(['m1']);
    s = { ...s, ...applySessionEvent(s, 's1', { type: 'message', message: msg('m1', 'Hello there!') }) };
    expect(s.chats.s1?.messages).toHaveLength(1);
  });

  it('adds a request and drops it once answered; status updates the chat', () => {
    const p = { id: 'r1', sessionId: 's1', tool: 'Bash', input: { command: 'npm test' }, ts: 1 } as Permission;
    let s: PhoneState = { ...empty };
    s = { ...s, ...applySessionEvent(s, 's1', { type: 'permission', permission: p }) };
    expect(s.chats.s1?.pending.map((x) => x.id)).toEqual(['r1']);
    s = { ...s, ...applySessionEvent(s, 's1', { type: 'permission', permission: { ...p, resolvedAs: 'allow' } }) };
    expect(s.chats.s1?.pending).toEqual([]);
    s = { ...s, ...applySessionEvent(s, 's1', { type: 'status', status: 'working' }) };
    expect(s.sessions.s1?.status).toBe('working');
  });

  it('Needs you: one row per live chat with an urgent item, newest first; done and archived chats never count', () => {
    const items: Attention[] = [
      { sessionId: 's2', projectId: 'p1', kind: 'question', since: 5 },
      { sessionId: 's1', projectId: 'p1', kind: 'permission', since: 3 },
      { sessionId: 's1', projectId: 'p1', kind: 'error', since: 4 },
      { sessionId: 's3', projectId: 'p1', kind: 'done', since: 1 },
      { sessionId: 's4', projectId: 'p1', kind: 'permission', since: 2 },
    ];
    const sessions = { s1: session(), s2: session({ id: 's2' }), s3: session({ id: 's3' }), s4: session({ id: 's4', archived: true }) };
    expect(needsYou({ attention: items, sessions, projects: [], snoozes: [] }).map((r) => r.session.id)).toEqual(['s2', 's1']);
    expect(chatsOf({ sessions }, 'p1').map((x) => x.id)).not.toContain('s4');
  });
});

describe('chat markdown', () => {
  it('renders a heading, a table cell with code, and an unclosed fence as code', () => {
    const text = '## Done\n\n| A | B |\n| --- | --- |\n| `ok` | apps/phone/src/parts/Message.tsx |\n\n```ts\nconst n = 1';
    render(<MessageView m={msg('m', text)} results={new Map()} />);
    expect(screen.getByRole('heading', { name: 'Done' })).toBeTruthy();
    expect(screen.getByTestId('md-table').textContent).toContain('ok');
    expect(screen.getByTestId('code-lang').textContent).toContain('ts');
    expect(screen.getByTestId('code-block').textContent).toContain('const n = 1');
    expect(screen.queryByText(/```ts/)).toBeNull();
  });
});

describe('routes, steps and questions', () => {
  it('round-trips every route', () => {
    for (const r of [{ name: 'home' }, { name: 'project', id: 'a b' }, { name: 'chat', id: 'x' }, { name: 'new-chat', projectId: 'p' }, { name: 'new-project' }] as const) {
      expect(parseRoute(hrefOf(r))).toEqual(r);
    }
  });

  it('names tool steps in plain words', () => {
    expect(stepTitle('Read', { file_path: '/repo/src/app.ts' })).toBe('Read app.ts');
    expect(stepTitle('Bash', { command: 'npm test\nmore' })).toBe('Ran npm test');
    expect(stepTitle('mcp__x__thing', {})).toBe('mcp__x__thing');
  });

  it('reads AskUserQuestion questions', () => {
    expect(questionsOf({ questions: [{ question: 'Which DB?', multiSelect: false, options: [{ label: 'Postgres' }, { label: 'SQLite', description: 'file' }] }] }))
      .toEqual([{ question: 'Which DB?', multiSelect: false, options: [{ label: 'Postgres' }, { label: 'SQLite', description: 'file' }] }]);
    expect(questionsOf(null)).toEqual([]);
  });

  it('offers only the CLIs with an account, and prefers an account not billed per token', () => {
    const profiles = [
      { id: 'c-api', provider: 'claude', metered: true }, { id: 'c-sub', provider: 'claude' }, { id: 'agy', provider: 'gemini', kind: 'antigravity-default' }, { id: 'grok', provider: 'grok' },
    ] as unknown as Profile[];
    expect(agentsOf(profiles)).toEqual(['claude', 'grok']);
    expect(accountFor(profiles, 'claude')?.id).toBe('c-sub');
  });

  // Ticket 1384: a Mac with only Claude and Gemini. The host marks the other agents' accounts `available: false`: the phone never offers them.
  it('never offers an agent the Mac marks as not installed (web and iPhone share the rule)', () => {
    const profiles = [
      { id: 'personal', provider: 'claude' }, { id: 'gemini', provider: 'gemini' }, { id: 'codex', provider: 'codex', available: false },
      { id: 'grok', provider: 'grok', available: false }, { id: 'cursor', provider: 'cursor', available: false },
    ] as unknown as Profile[];
    expect(agentsOf(profiles)).toEqual(['claude', 'gemini']);
    expect(accountFor(profiles, 'grok')).toBeUndefined();
    expect(coreAccountFor(profiles, 'codex')).toBeUndefined();
    expect(coreAccountFor(profiles, 'gemini')?.id).toBe('gemini');
  });
});

describe('approval card on the phone', () => {
  const conn = (call: ReturnType<typeof vi.fn>) => ({ call } as unknown as Connection);

  it('Allow on an unrated request whose whole command is on the card answers it in one tap (IDX-1343)', async () => {
    const call = vi.fn().mockResolvedValue({});
    usePhone.setState({ conn: 'online' });
    render(<ConnContext.Provider value={conn(call)}><PermissionCard sessionId="s1" p={{ id: 'r1', sessionId: 's1', tool: 'Bash', input: { command: 'npm test' }, ts: 1, allowAlways: true } as Permission} /></ConnContext.Provider>);
    expect(screen.getByTestId('command').textContent).toBe('npm test');
    expect(screen.getByRole('button', { name: PHONE_WEB.copy.approval.alwaysChat })).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('allow'));
    expect(screen.queryByTestId('allow-confirm')).toBeNull();
    expect(call).toHaveBeenCalledWith('session.answerPermission', { id: 's1', permissionId: 'r1', decision: 'allow' });
  });

  it('a question sends the picked option as its answer', async () => {
    const call = vi.fn().mockResolvedValue({});
    const p = { id: 'q1', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, ts: 1, input: { questions: [{ question: 'Which DB?', multiSelect: false, options: [{ label: 'Postgres' }, { label: 'SQLite' }] }] } } as Permission;
    render(<ConnContext.Provider value={conn(call)}><PermissionCard sessionId="s1" p={p} /></ConnContext.Provider>);
    expect(screen.getByRole('button', { name: PHONE_REMOTE.app.sendAnswer })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'SQLite' }));
    await userEvent.click(screen.getByRole('button', { name: PHONE_REMOTE.app.sendAnswer }));
    expect(call).toHaveBeenCalledWith('session.answerPermission', { id: 's1', permissionId: 'q1', decision: 'allow', answers: { 'Which DB?': 'SQLite' } });
  });
});
