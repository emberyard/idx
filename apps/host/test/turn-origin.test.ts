import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

/** IDX-1587: a coordinator may hand a note on only in a turn the person started; the session service tells which. */
describe('who started a chat\'s turn', () => {
  it('a window\'s send starts a person turn; any other send to an idle chat (a notice, a wake, another chat) starts an automatic one', async () => {
    env = makeSessionEnv({ holdPrefix: 'HOLD' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(env.sessions.turnByPerson(s.id)).toBe(false);
    env.sessions.expectPerson(s.id);
    await env.sessions.send(s.id, { text: 'HOLD hello' });
    await vi.waitFor(() => expect(env.sessions.get(s.id).status).toBe('working'));
    expect(env.sessions.turnByPerson(s.id)).toBe(true);
    const other = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(other.id, { text: 'HOLD Continue' });
    await vi.waitFor(() => expect(env.sessions.get(other.id).status).toBe('working'));
    expect(env.sessions.turnByPerson(other.id)).toBe(false);
  });
});

/** IDX-1587 (chain fixes): "started by the person" is per turn: set by a window's message, never inherited, cleared when the turn ends. */
describe('a turn started by the person is tracked per turn', () => {
  it('a turn that ends leaves no mark behind: a later turn another chat started is not the person\'s (stale flag)', async () => {
    env = makeSessionEnv({ autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.sessions.expectPerson(s.id);
    await env.sessions.send(s.id, { text: 'hello' });
    await vi.waitFor(() => expect(env.sessions.get(s.id).status).not.toBe('working'));
    expect(env.sessions.turnByPerson(s.id)).toBe(false); // the turn is over
    await env.sessions.send(s.id, { text: 'note from another chat' }); // a chain: person > CEO > this chat
    expect(env.sessions.turnByPerson(s.id)).toBe(false);
    await vi.waitFor(() => expect(env.sessions.get(s.id).status).not.toBe('working'));
    expect(env.sessions.turnByPerson(s.id)).toBe(false);
  });

  it('a note from another chat that joins a RUNNING person turn makes it automatic; a person message cannot make it theirs again', async () => {
    env = makeSessionEnv({ holdPrefix: 'HOLD' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.sessions.expectPerson(s.id);
    await env.sessions.send(s.id, { text: 'HOLD the long step' });
    await vi.waitFor(() => expect(env.sessions.get(s.id).status).toBe('working'));
    expect(env.sessions.turnByPerson(s.id)).toBe(true);
    await env.sessions.send(s.id, { text: 'a note another chat sent' });
    expect(env.sessions.turnByPerson(s.id)).toBe(false);
    env.sessions.expectPerson(s.id);
    await env.sessions.send(s.id, { text: 'and the person adds a word' });
    expect(env.sessions.turnByPerson(s.id)).toBe(false);
  });

  it('person > CEO > Team Lead: the Team Lead\'s turn (started by the CEO\'s note) is not the person\'s, even though its last turn was', async () => {
    env = makeSessionEnv({ holdPrefix: 'HOLD' });
    const ceo = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const lead = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.sessions.expectPerson(lead.id); // an earlier turn the person typed into the Team Lead's own window, still running (it waits on its Workers)
    await env.sessions.send(lead.id, { text: 'HOLD waiting on workers' });
    env.sessions.expectPerson(ceo.id);
    await env.sessions.send(ceo.id, { text: 'HOLD hand work to the project' });
    await vi.waitFor(() => expect(env.sessions.get(ceo.id).status).toBe('working'));
    expect(env.sessions.turnByPerson(ceo.id)).toBe(true);
    expect(env.sessions.turnByPerson(lead.id)).toBe(true);
    await env.sessions.send(lead.id, { text: 'From the CEO: build the thing' }); // the CEO's note, not typed in a window
    expect(env.sessions.turnByPerson(lead.id)).toBe(false);
    expect(env.sessions.turnByPerson(ceo.id)).toBe(true); // the CEO's own turn is untouched
  });
});

describe('a question the host raises for the person (a held note)', () => {
  const ask = (id: string, onAnswer: (p: string | null) => void) => env.sessions.askPerson(id, { question: 'Send this note to X? It runs without asking.', header: 'Send a note?', options: [{ label: 'Send', description: 's' }, { label: "Don't send", description: 'n' }], onAnswer });

  it('shows as the ordinary question card, waits for the person, and hands the chosen label on; the chat goes back to where it was', async () => {
    env = makeSessionEnv({ autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const before = env.sessions.get(s.id).status;
    const got: Array<string | null> = [];
    const id = ask(s.id, (p) => got.push(p));
    expect(env.sessions.get(s.id).status).toBe('needs_you');
    const pending = env.sessions.messages(s.id).pendingPermissions.find((p) => p.id === id);
    expect(pending).toMatchObject({ isQuestion: true, tool: 'AskUserQuestion' });
    await env.sessions.answerPermission(s.id, id, 'allow', { via: 'mac', answers: { 'Send this note to X? It runs without asking.': 'Send' } });
    await vi.waitFor(() => expect(got).toEqual(['Send']));
    expect(env.sessions.get(s.id).status).toBe(before);
    expect(env.sessions.messages(s.id).pendingPermissions.some((p) => p.id === id)).toBe(false);
  });

  it('no chat can answer it (via agent is refused), and a deny hands on nothing', async () => {
    env = makeSessionEnv({ autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const got: Array<string | null> = [];
    const id = ask(s.id, (p) => got.push(p));
    await expect(env.sessions.answerPermission(s.id, id, 'allow', { via: 'agent', answers: { q: 'Send' } })).rejects.toThrow(/Only the person/);
    expect(got).toEqual([]);
    await env.sessions.answerPermission(s.id, id, 'deny', { via: 'mac' });
    await vi.waitFor(() => expect(got).toEqual([null]));
  });
});

/** ticket 1758: the person's own words are marked in the stored text; a message another chat or the app sent is not. */
describe('the person\'s words are marked', () => {
  it('a window\'s send is stored with by: person; a note from another chat is not', async () => {
    env = makeSessionEnv({ autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.sessions.expectPerson(s.id);
    await env.sessions.send(s.id, { text: 'typed by the person' });
    await vi.waitFor(() => expect(env.sessions.get(s.id).status).not.toBe('working'));
    await env.sessions.send(s.id, { text: 'sent by another chat' });
    await vi.waitFor(() => expect(env.sessions.get(s.id).status).not.toBe('working'));
    const users = env.sessions.messages(s.id).messages.filter((m) => m.role === 'user');
    const textOf = (m: (typeof users)[number]) => m.parts.find((p) => p.type === 'text') as { text: string; by?: string } | undefined;
    expect(users.map((m) => [textOf(m)?.text, textOf(m)?.by])).toEqual([['typed by the person', 'person'], ['sent by another chat', undefined]]);
  });
});
