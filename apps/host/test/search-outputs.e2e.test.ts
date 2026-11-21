import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { startHost, type RunningHost } from '../src/index.js';
import { recallHomes } from '../src/recall/sources.js';
import { FakeDriver } from '../src/testing.js';
import { claudeChat } from './fixtures/recall-corpus.js';

let dataDir: string;
const hosts: RunningHost[] = [];
const clients: RpcClient[] = [];

beforeEach(() => { dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-search-e2e-'))); });
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  for (const h of hosts.splice(0)) await h.close();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('search and outputs on an isolated host', { timeout: 90_000 }, () => {
  it('finds a past-chat line and an app chat, and keeps a file after the working copy is removed', async () => {
    const home = join(dataDir, 'home');
    claudeChat(home, {
      id: 'c-lumen', cwd: '/tmp/lumen-project', day: 1, title: 'Lumen',
      turns: [['note the shelf', 'shelf is fine'], ['find lumenledger in the books', 'after the ledger']],
    });
    const made: FakeDriver[] = [];
    const host = await startHost({
      dataDir, eagerResume: 0, insecureSecrets: true, log: () => undefined,
      recallHomes: () => recallHomes(home, {}),
      drivers: { claude: (id) => { const d = new FakeDriver(id, { autoReply: true }); made.push(d); return d; } },
    });
    hosts.push(host);
    const client = createRpcClient(new WebSocket(host.url));
    clients.push(client);
    await client.ready;

    await client.call('recall.rebuild', {});
    const deadline = Date.now() + 20_000;
    let status = await client.call('recall.status', {});
    while ((status.state !== 'ready' || status.messages < 1) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
      status = await client.call('recall.status', {});
    }
    expect(status.state).toBe('ready');
    expect(status.messages).toBeGreaterThan(0);

    const past = await client.call('session.search', { query: 'lumenledger', limit: 10 });
    const line = past.find((h) => h.snippet.toLowerCase().includes('lumenledger'));
    expect(line).toBeTruthy();
    expect((line!.before ?? '').length + (line!.after ?? '').length).toBeGreaterThan(0);
    expect(await client.call('session.search', { query: 'tooloutputword', limit: 5 })).toEqual([]);
    expect(await client.call('session.search', { query: 'zebra', limit: 5 })).toEqual([]);

    const project = await client.call('project.createSandbox', { name: 'Search demo' });
    writeFileSync(join(project.path, 'report.md'), '# Report\n\nheliofolio in the body\n');
    const session = await client.call('session.create', { projectId: project.id, kind: 'claude' });
    await client.call('session.send', { id: session.id, input: { text: 'please remember quartzmarker' } });
    const indexed = await client.call('session.search', { query: 'quartzmarker', limit: 5 });
    expect(indexed.some((h) => h.sessionId === session.id && h.snippet.includes('quartzmarker'))).toBe(true);

    await client.call('session.send', { id: session.id, input: { text: 'edit report.md' } });
    let listed = await client.call('output.list', { projectId: project.id });
    const until = Date.now() + 5_000;
    while (listed.length === 0 && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 50));
      listed = await client.call('output.list', { projectId: project.id });
    }
    expect(listed.map((f) => f.name)).toContain('report.md');
    const file = listed.find((f) => f.name === 'report.md')!;
    unlinkSync(join(project.path, 'report.md'));
    const preview = await client.call('output.preview', { id: file.id });
    expect(preview.sourceGone).toBe(true);
    expect(preview.text).toContain('heliofolio');
    const found = await client.call('session.search', { query: 'heliofolio', limit: 5 });
    expect(found.some((h) => h.outputId === file.id)).toBe(true);
  });

  it('a past chat whose time has a fraction of a millisecond is still found', async () => {
    const home = join(dataDir, 'home');
    const dir = join(home, '.claude', 'projects', '-tmp-fraction');
    mkdirSync(dir, { recursive: true });
    const row = {
      type: 'user', sessionId: 'c-fraction', cwd: '/tmp/fraction', isSidechain: false,
      timestamp: 1_700_000_000_000.81,
      message: { role: 'user', content: 'remember the word fractionalneedle' },
    };
    writeFileSync(join(dir, 'c-fraction.jsonl'), `${JSON.stringify(row)}\n`);
    const host = await startHost({
      dataDir, eagerResume: 0, insecureSecrets: true, log: () => undefined,
      recallHomes: () => recallHomes(home, {}),
      drivers: { claude: (id) => new FakeDriver(id, { autoReply: true }) },
    });
    hosts.push(host);
    const client = createRpcClient(new WebSocket(host.url));
    clients.push(client);
    await client.ready;
    await client.call('recall.rebuild', {});
    const deadline = Date.now() + 20_000;
    let status = await client.call('recall.status', {});
    while ((status.state !== 'ready' || status.messages < 1) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
      status = await client.call('recall.status', {});
    }
    const hits = await client.call('session.search', { query: 'fractionalneedle', limit: 5 });
    expect(hits.some((h) => h.snippet.includes('fractionalneedle'))).toBe(true);
    expect(hits.every((h) => Number.isInteger(h.ts))).toBe(true);
  });
});
