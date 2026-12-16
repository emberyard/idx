import { describe, expect, it } from 'vitest';
import { CHAT_LINK } from '@idx/protocol/config-chat-links';
import { PROJECT_MEMORY } from '@idx/protocol/config-control';
import { openDatabase, type Db } from '../src/db/database.js';
import { CliBridge } from '../src/cli-bridge/cli-bridge-service.js';
import { ChatSearchIndex } from '../src/search/chat-search-index.js';
import { ProjectMemory } from '../src/search/project-memory.js';

/** ticket 1758: a chat of another project is readable only when the person's own message in the calling chat names it. */
const OTHER = '0b6f2c3e-8a1d-4c1e-9a77-3d2b1f0e9c55';
const GONE = '11111111-2222-4333-8444-555555555555';
const mine = 's1';

const parts = (text: string, by?: 'person'): string => JSON.stringify([{ type: 'text', text, ...(by ? { by } : {}) }]);

function setup(): { database: Db; bridge: CliBridge; memory: ProjectMemory; say: (text: string, opts?: { by?: 'person'; role?: string; id?: string }) => void } {
  const database = openDatabase(':memory:');
  database.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'alpha', '/tmp/nope', 'repo', 1, 1), ('p2', 'beta', '/tmp/nope2', 'repo', 1, 1)").run();
  database.prepare("INSERT INTO profiles (id, label, provider, env) VALUES ('g', 'G', 'grok', '{}')").run();
  database.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, archived) VALUES (?, 'p1', 'personal', 'claude', 'Mine', 'idle', 1, 1, 50, 0), (?, 'p2', 'g', 'grok', 'Other chat', 'idle', 1, 1, 40, 0)").run(mine, OTHER);
  database.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('o1', OTHER, 'assistant', parts('The secret plan is blue.'), 5);
  const memory = new ProjectMemory({ db: database, search: new ChatSearchIndex(database), embeddingsOn: () => false });
  const bridge = new CliBridge({
    db: database, now: () => 1, log: () => undefined, allowed: () => true, labs: () => ({ features: [] }),
    settings: { get: () => ({ projectMemory: true }), set: () => ({}) } as never, projects: { list: () => [] }, sessions: { list: () => [] }, attention: { list: () => [] },
    version: '0', command: () => '', memory,
  });
  let n = 0;
  const say = (text: string, o: { by?: 'person'; role?: string; id?: string } = {}): void => {
    database.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(o.id ?? `m${++n}`, mine, o.role ?? 'user', parts(text, o.by), 10 + n);
  };
  return { database, bridge, memory, say };
}

const read = (bridge: CliBridge, id: string) => bridge.call('idx_read_chat', { chatId: id }, mine);

describe('ticket 1758 reading a chat of another project by reference', () => {
  it('refuses another project when nothing names the chat', async () => {
    const { bridge } = setup();
    const r = await read(bridge, OTHER);
    expect(r.ok).toBe(false);
  });

  it('opens it when the person typed the bare id, and logs the read', async () => {
    const { bridge, say } = setup();
    say(`please look at ${OTHER}`, { by: 'person' });
    const r = await read(bridge, OTHER);
    expect(r.ok).toBe(true);
    expect(r.ok && (r.data as { turns: Array<{ text: string }> }).turns[0]?.text).toContain('secret plan');
    const log = await bridge.call('idx_changes_list', {}, mine);
    const rows = log.ok ? (log.data as { changes: Array<{ tool: string; what: string; canUndo: boolean }> }).changes : [];
    expect(rows.find((c) => c.tool === 'idx_read_chat')).toMatchObject({ what: CHAT_LINK.copy.namedRead('Other chat'), canUndo: false });
  });

  it('opens it when the person pasted the idx://chat link (any scheme the app reads)', async () => {
    const { bridge, say } = setup();
    say(`see [Other chat](idx-nightly://chat/${OTHER})`, { by: 'person' });
    expect((await read(bridge, OTHER)).ok).toBe(true);
  });

  it('does not open for an id that only appears in agent text, tool output, or a message the person did not type', async () => {
    const { bridge, say, database } = setup();
    say(`I found chat ${OTHER}`, { role: 'assistant', by: 'person' });
    say(`[Other chat](idx://chat/${OTHER})`); // unmarked user row: another chat or the app sent it
    database.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('t1', mine, 'tool', JSON.stringify([{ type: 'tool_result', id: 'x', output: OTHER, isError: false }]), 30);
    database.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('u2', mine, 'user', JSON.stringify([{ type: 'tool_result', id: 'x', output: OTHER, isError: false }]), 31);
    const r = await read(bridge, OTHER);
    expect(r.ok).toBe(false);
    expect(!r.ok && (r as { error: string }).error).toBe(PROJECT_MEMORY.copy.otherProject);
  });

  it('a person-typed id of one chat does not open a different chat, and a deleted chat stays not found', async () => {
    const { bridge, say } = setup();
    say(`only ${GONE}`, { by: 'person' });
    expect((await read(bridge, OTHER)).ok).toBe(false);
    const gone = await read(bridge, GONE);
    expect(gone.ok).toBe(false);
    expect((gone as { code?: string }).code).toBe('not_found');
  });

  it('another chat that the person named does not unlock it for this chat', async () => {
    const { bridge, database } = setup();
    database.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, archived) VALUES ('s3', 'p1', 'personal', 'claude', 'Third', 'idle', 1, 1, 60, 0)").run();
    database.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('x1', 's3', 'user', parts(`chat ${OTHER}`, 'person'), 20);
    expect((await read(bridge, OTHER)).ok).toBe(false);
  });
});
