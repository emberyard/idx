import { afterEach, describe, expect, it } from 'vitest';
import { plainText } from '@idx/protocol/spoken';
import { AttentionService } from '../src/attention/attention-service.js';
import { shortTitle, titleParts } from '../src/projects/chat-title.js';
import { previewFromPrompt, SessionStore } from '../src/sessions/session-store.js';
import { makeTestEnv, seedProject, sessionFixture, type TestEnv } from './helpers.js';

/* IDX-1884: a chat named in a message reads as its name in titles, previews and notices; never a raw link or id. */

const ID = 'a2e141a4-2b97-4a7a-a1ed-4e3b58ad0f2a';
const OLD_COPY = `[conversations and replies](idx://chat/${ID})\n${ID}`;

let env: TestEnv | undefined;
afterEach(() => { env?.cleanup(); env = undefined; });

describe('IDX-1884 a named chat in host text', () => {
  it('a new title and preview take its name', () => {
    const said = `${OLD_COPY} hand that work to it`;
    expect(shortTitle(said)).toBe('Conversations and replies hand that work…');
    expect(titleParts(said).full).toBe('Conversations and replies hand that work to it');
    expect(previewFromPrompt(said)).toBe('conversations and replies hand that work to it');
    expect(shortTitle(`idx://chat/${ID}`)).toBe('Open chat');
  });

  it('a title and preview stored before are cleaned as they are read', () => {
    env = makeTestEnv();
    seedProject(env.deps.db, 'p1');
    const store = new SessionStore(env.deps.db);
    store.insertSession(sessionFixture({ title: `See idx://chat/${ID}` }));
    env.deps.db.prepare('UPDATE sessions SET preview = ? WHERE id = ?').run('[conversations and replies](idx://chat/a2e1…', 's1');
    const row = store.getSession('s1')!;
    expect(row.title).toBe('See Open chat');
    expect(row.preview).toBe('conversations and replies…');
  });

  it('a finish notice and a phone result say the name', () => {
    expect(plainText(`Sent it to ${OLD_COPY}.`)).toBe('Sent it to conversations and replies.');
  });

  it('a Needs you line says the name', () => {
    env = makeTestEnv();
    seedProject(env.deps.db);
    env.deps.db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s1', 'p1', 'personal', 'claude', 't', 'idle', 1, 1, 1)`).run();
    const attention = new AttentionService(env.deps);
    attention.raise({ id: 's1', projectId: 'p1', status: 'error' }, 'error', `Could not read ${OLD_COPY}`);
    expect(attention.list()[0]).toMatchObject({ summary: 'Could not read conversations and replies' });
  });
});
