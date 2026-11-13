import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROJECT_MEMORY } from '@idx/protocol/config-control';
import { openDatabase, type Db } from '../src/db/database.js';
import { CliBridge } from '../src/cli-bridge/cli-bridge-service.js';
import { ChatSearchIndex } from '../src/search/chat-search-index.js';
import { ProjectMemory, cosine, hashEmbed, hybridScore, toyEmbed } from '../src/search/project-memory.js';

const text = (t: string): string => JSON.stringify([{ type: 'text', text: t }]);

function db(): Db {
  const database = openDatabase(':memory:');
  database.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'alpha', '/tmp/nope', 'repo', 1, 1), ('p2', 'beta', '/tmp/nope2', 'repo', 1, 1)").run();
  database.prepare("INSERT INTO profiles (id, label, provider, env) VALUES ('g', 'G', 'grok', '{}')").run();
  database.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, archived) VALUES ('s1', 'p1', 'personal', 'claude', 'Signing decision', 'idle', 1, 1, 50, 0), ('s2', 'p2', 'g', 'grok', 'Other project', 'idle', 1, 1, 40, 0)").run();
  return database;
}

describe('IDX-1127 project memory', () => {
  it('a CLI finds an old decision in its own project and cannot read another project', () => {
    const database = db();
    const dir = mkdtempSync(join(tmpdir(), 'idx-mem-'));
    database.prepare('UPDATE projects SET path = ? WHERE id = ?').run(dir, 'p1');
    writeFileSync(join(dir, '.gitignore'), 'secret/\n');
    writeFileSync(join(dir, 'DECISION.md'), 'We will rotate the signing certificate before the release.\n');
    mkdirSync(join(dir, 'secret'));
    writeFileSync(join(dir, 'secret', 'note.md'), 'signing certificate hidden\n');
    const search = new ChatSearchIndex(database);
    database.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('m1', 's1', 'user', text('Decision: rotate the signing certificate before the release.'), 10);
    database.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('m2', 's2', 'assistant', text('Decision: rotate the signing certificate in beta.'), 11);
    const memory = new ProjectMemory({ db: database, search, embeddingsOn: () => false });
    const settings = { get: () => ({ projectMemory: true }), set: () => ({}) };
    const bridge = new CliBridge({
      db: database, now: () => 1, log: () => undefined, allowed: () => true, labs: () => ({ features: [] }),
      settings: settings as never, projects: { list: () => [] }, sessions: { list: () => [] }, attention: { list: () => [] },
      version: '0', command: () => '', memory,
    });
    return bridge.call('idx_search', { query: 'signing certificate', scope: 'both' }, 's1').then(async (hit) => {
      expect(hit.ok).toBe(true);
      if (!hit.ok) return;
      const data = hit.data as { chats: Array<{ chatId: string }>; files: Array<{ path: string }> };
      expect(data.chats.map((c) => c.chatId)).toEqual(['s1']);
      expect(data.files.map((f) => f.path)).toEqual(['DECISION.md']);
      const read = await bridge.call('idx_read_chat', { chatId: 's1' }, 's1');
      expect(read.ok && (read.data as { turns: Array<{ text: string }> }).turns[0]?.text).toContain('rotate the signing certificate');
      const denied = await bridge.call('idx_read_chat', { chatId: 's2' }, 's1');
      expect(denied.ok).toBe(false);
      const off = new ProjectMemory({ db: database, search, embeddingsOn: () => false });
      await expect(Promise.resolve().then(() => off.summary('s1', { projectMemory: false }))).rejects.toThrow(/off/);
      rmSync(dir, { recursive: true, force: true });
      database.close();
    });
  });

  it('a toy local model ranks a synonym the keyword index misses; the hash embed does not', () => {
    const table = { certificate: [1, 0], signing: [1, 0], deploy: [0, 1] } as const;
    const query = toyEmbed('certificate', table);
    const synonym = toyEmbed('signing key rotation', table);
    const other = toyEmbed('deploy the site', table);
    expect(cosine(query, synonym)).toBeGreaterThan(cosine(query, other));
    expect(hybridScore(0, cosine(query, synonym), true)).toBeGreaterThan(0);
    expect(hybridScore(0.5, 0.9, false)).toBe(0.5);
    const hashQ = hashEmbed('certificate', PROJECT_MEMORY.embedDims);
    const hashSyn = hashEmbed('signing', PROJECT_MEMORY.embedDims);
    expect(Math.abs(cosine(hashQ, hashSyn))).toBeLessThan(1);
  });

  it('a symlink that leaves the project is not read', () => {
    const database = db();
    const dir = mkdtempSync(join(tmpdir(), 'idx-mem-'));
    const outside = mkdtempSync(join(tmpdir(), 'idx-mem-out-'));
    database.prepare('UPDATE projects SET path = ? WHERE id = ?').run(dir, 'p1');
    writeFileSync(join(dir, 'DECISION.md'), 'We will rotate the signing certificate before the release.\n');
    writeFileSync(join(outside, 'secret.md'), 'zzsecret should stay outside the project\n');
    symlinkSync(join(outside, 'secret.md'), join(dir, 'leak.md'));
    mkdirSync(join(outside, 'nested'));
    writeFileSync(join(outside, 'nested', 'more.md'), 'zzsecret nested outside\n');
    symlinkSync(join(outside, 'nested'), join(dir, 'linked-dir'));
    const memory = new ProjectMemory({ db: database, search: { search: () => [] } as never, embeddingsOn: () => false });
    const leaked = memory.search('s1', { projectMemory: true }, { query: 'zzsecret', scope: 'files' });
    expect(leaked.files).toEqual([]);
    const kept = memory.search('s1', { projectMemory: true }, { query: 'signing certificate', scope: 'files' });
    expect((kept.files as Array<{ path: string }>).map((f) => f.path)).toEqual(['DECISION.md']);
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
    database.close();
  });

  it('a negative or NaN row limit stays bounded', () => {
    const database = db();
    const insert = database.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, archived) VALUES (?, 'p1', 'personal', 'claude', 't', 'idle', 1, 1, ?, 0)");
    for (let i = 0; i < 30; i++) insert.run(`x${i}`, 100 + i);
    const memory = new ProjectMemory({ db: database, search: { search: () => [] } as never, embeddingsOn: () => false });
    const neg = memory.listChats('s1', { projectMemory: true }, { limit: -1 }) as { chats: unknown[] };
    expect(neg.chats).toHaveLength(PROJECT_MEMORY.listDefault);
    const nan = memory.listChats('s1', { projectMemory: true }, { limit: Number.NaN }) as { chats: unknown[] };
    expect(nan.chats).toHaveLength(PROJECT_MEMORY.listDefault);
    const one = memory.listChats('s1', { projectMemory: true }, { limit: 1 }) as { chats: unknown[] };
    expect(one.chats).toHaveLength(1);
    database.close();
  });
});
