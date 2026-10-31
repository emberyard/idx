import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv | undefined;
afterEach(() => { env?.cleanup(); env = undefined; });

const settle = async (e: SessionEnv, id: string) => { await new Promise((r) => setTimeout(r, 20)); await e.sessions.refreshLabels(id); };

describe('IDX-702 labels in the host', () => {
  it('reads ticket, branch, area, files and the ticket prefix on an automatic title', async () => {
    const e = makeSessionEnv({ autoReply: true, labelBranch: async () => 'feat/IDX-123-sidebar' });
    env = e;
    mkdirSync(join(e.root, 'apps', 'host'), { recursive: true });
    writeFileSync(join(e.root, 'apps', 'host', 'a.ts'), 'x\n');
    const session = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    await e.sessions.send(session.id, { text: 'Tidy the sidebar please' });
    await e.sessions.send(session.id, { text: 'edit apps/host/a.ts' });
    await settle(e, session.id);
    const s = e.sessions.get(session.id);
    expect(s.labels?.ticket).toBe('IDX-123');
    expect(s.labels?.branch).toBe('feat/IDX-123-sidebar');
    expect(s.labels?.areas).toEqual(['apps/host']);
    expect(s.labels?.did?.files).toBe(1);
    expect(s.labels?.cli).toBe('claude');
    expect(s.titleSource).toBe('auto-local');
    expect(s.title.startsWith('IDX-123 · ')).toBe(true);
  });

  it('never touches a title the person set', async () => {
    const e = makeSessionEnv({ autoReply: true, labelBranch: async () => 'feat/IDX-123-sidebar' });
    env = e;
    const { session } = await e.sessions.quickStart();
    await e.sessions.send(session.id, { text: 'Tidy the sidebar please' });
    e.sessions.rename(session.id, 'My own name');
    await settle(e, session.id);
    const s = e.sessions.get(session.id);
    expect(s.title).toBe('My own name');
    expect(s.labels?.ticket).toBe('IDX-123');
  });

  it('a git failure or a throwing branch reader leaves the chat as it was and the message goes through', async () => {
    const e = makeSessionEnv({ autoReply: true, labelBranch: async () => { throw new Error('git exploded'); } });
    env = e;
    const { session } = await e.sessions.quickStart();
    await e.sessions.send(session.id, { text: 'Tidy the sidebar' });
    const before = e.sessions.get(session.id).title;
    await settle(e, session.id);
    const s = e.sessions.get(session.id);
    expect(s.title).toBe(before);
    expect(e.sessions.messages(session.id).messages.some((m) => m.role === 'user')).toBe(true);
  });

  it('stores nothing when there is nothing to say, and survives a stored value that no longer fits', async () => {
    const e = makeSessionEnv({ autoReply: true });
    env = e;
    const { session } = await e.sessions.quickStart();
    await e.sessions.send(session.id, { text: 'hello there' });
    await settle(e, session.id);
    expect(e.sessions.get(session.id).labels).toEqual({ cli: 'claude' });
    e.deps.db.prepare('UPDATE sessions SET labels = ? WHERE id = ?').run('{"pr":"nope"}', session.id);
    expect(e.sessions.get(session.id).labels).toBeUndefined();
    await settle(e, session.id);
    expect(e.sessions.get(session.id).labels).toEqual({ cli: 'claude' });
  });
});
