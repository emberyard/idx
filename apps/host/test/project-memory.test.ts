import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
      // IDX-1497: each hit names its chat and carries a link that opens it.
      expect((data.chats as Array<{ title?: string; link?: string }>)[0]).toMatchObject({ title: 'Signing decision', link: '[Signing decision](idx://chat/s1)' });
      expect(data.files.map((f) => f.path)).toEqual(['DECISION.md']);
      const read = await bridge.call('idx_read_chat', { chatId: 's1' }, 's1');
      expect(read.ok && (read.data as { turns: Array<{ text: string }> }).turns[0]?.text).toContain('rotate the signing certificate');
      expect(read.ok && (read.data as { link?: string }).link).toBe('[Signing decision](idx://chat/s1)');
      const list = await bridge.call('idx_list_chats', {}, 's1');
      expect(list.ok && (list.data as { chats: Array<{ link?: string }> }).chats.map((c) => c.link)).toEqual(['[Signing decision](idx://chat/s1)']);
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
});
