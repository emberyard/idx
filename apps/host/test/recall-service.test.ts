import { chatLinkMarkdown } from '@idx/protocol/config-chat-links';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CLI_BRIDGE } from '@idx/protocol/config';
import { isRecallTool, RECALL } from '@idx/protocol/config-recall';
import type { HostSettings } from '@idx/protocol/schemas';
import { CliBridge } from '../src/cli-bridge/cli-bridge-service.js';
import { CONTROL_TOOLS } from '@idx/protocol/control-tools';
import { openDatabase } from '../src/db/database.js';
import { RecallService } from '../src/recall/recall-service.js';
import { recallHomes } from '../src/recall/sources.js';
import { buildCorpus, claudeChat, FAKE_KEY } from './fixtures/recall-corpus.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

const dirs: string[] = [];
const notes: Array<{ sessionId: string; line: string }> = [];
let env: SessionEnv | undefined;
afterEach(async () => {
  if (env) { await env.sessions.stopAll(); env.cleanup(); env = undefined; }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

let svcSettings: Partial<HostSettings> = {};
async function setup(store: Partial<HostSettings> = {}, held: ReadonlySet<string> = new Set()): Promise<{ svc: RecallService; data: string; store: Partial<HostSettings> }> {
  svcSettings = store;
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-recall-svc-')));
  dirs.push(root);
  const home = join(root, 'home');
  buildCorpus(home);
  const data = join(root, 'data');
  const svc = new RecallService({
    dataDir: root, log: () => {}, now: () => Date.now(), settings: { get: () => ({ sandboxCleanupDays: 14, ...store }) as HostSettings },
    homes: () => recallHomes(home, {}), heldBy: (cli, id) => (cli === 'claude' && id === 'c-goa' ? { sessionId: 's-goa', projectId: 'p1' } : undefined),
    projectOf: (folder) => (folder === '/work/fitness' ? 'p-fit' : undefined),
    noteRead: (sessionId, line) => { notes.push({ sessionId, line }); },
    heldNow: () => (_cli, id) => held.has(id),
  });
  await svc.passNow();
  return { svc, data, store };
}

const json = (t: { text: string }): Record<string, unknown> => JSON.parse(t.text) as Record<string, unknown>;

describe('IDX-1555 folders say when they are gone', () => {
  it('marks a folder that is not on disk as missing', async () => {
    const { svc } = await setup();
    const all = svc.folders({});
    expect(all.length).toBeGreaterThan(0);
    for (const f of all) expect(f.missing).toBe(f.folder ? true : undefined); // the fixture folders (/work/...) are not on this disk; '' = no folder recorded
    svc.stop();
  });
});

describe('ticket 1871 folder counts', () => {
  it('leaves out the chats the app holds: they did not come from a terminal', async () => {
    const total = async (held: string[]) => { const { svc } = await setup({}, new Set(held)); const n = svc.counts().folders.reduce((a, f) => a + f.chats, 0); svc.stop(); return n; };
    expect(await total(['c-goa'])).toBe((await total([])) - 1);
  });
});

describe('IDX-920 past chats service', () => {
  it('status, search and the reader (held chat and project named)', async () => {
    const { svc } = await setup();
    expect(svc.status()).toMatchObject({ enabled: true, state: 'ready', chats: 26 });
    const goa = svc.search({ query: 'goa villa' })[0]!;
    expect(svc.read({ id: goa.id, seq: goa.seq }).heldBy).toEqual({ sessionId: 's-goa', projectId: 'p1' });
    const food = svc.search({ query: 'rotis' })[0]!;
    expect(svc.read({ id: food.id }).projectId).toBe('p-fit');
    expect(() => svc.read({ id: '424242' })).toThrow();
  });

  it('switching the index off removes the index file and answers nothing', async () => {
    const { svc, store } = await setup();
    expect(existsSync(svc.file)).toBe(true);
    store.recallIndex = false;
    expect(svc.status().state).toBe('off');
    expect(existsSync(svc.file)).toBe(false);
    expect(svc.search({ query: 'goa' })).toEqual([]);
    expect(svc.toolSearch({ query: 'goa' })).toEqual({ text: RECALL.copy.indexOff, isError: true });
  });

  it('IDX-1497 search tool: a past chat an IDX chat holds carries that chat id and a link that opens it; others carry none', async () => {
    const { svc } = await setup();
    const s = json(svc.toolSearch({ query: 'goa villa' }));
    const results = s.results as Array<{ title: string; chatId?: string; link?: string }>;
    const goa = results.find((x) => x.chatId === 's-goa');
    expect(goa?.link).toBe(chatLinkMarkdown(goa!.title, 's-goa'));
    expect(goa?.link).toMatch(/^\[Plan the trip to Goa[^\]]*\]\(idx:\/\/chat\/s-goa\)$/);
    const food = (json(svc.toolSearch({ query: 'rotis' })).results as Array<{ chatId?: string; link?: string }>);
    expect(food.length).toBeGreaterThan(0);
    expect(food.every((x) => x.chatId === undefined && x.link === undefined)).toBe(true);
  });

  it('search tool: excerpts with ids, the calling chat left out, quoted reads, secrets removed', async () => {
    const { svc } = await setup();
    const tools = svc.toolsFor('caller', () => 'c-pkill');
    const s = json(await tools.search({ query: 'pkill running app' }));
    const results = s.results as Array<Record<string, unknown>>;
    expect(results.length).toBeGreaterThan(0);
    expect(results.some((r) => r.title === 'Agent killed the running app')).toBe(false); // that is the caller itself
    expect(results[0]).toMatchObject({ id: expect.any(String), message: expect.any(Number), tool: expect.any(String), folder: expect.any(String), date: expect.stringMatching(/^\d{4}-/) });
    const sec = json(await tools.search({ query: 'deploy script key' }));
    const hit = (sec.results as Array<{ id: string; message: number; excerpt: string }>)[0]!;
    expect(hit.excerpt).toContain(RECALL.redacted);
    const read = await tools.read({ id: hit.id, message: hit.message });
    expect(read.text).not.toContain(FAKE_KEY);
    const r = json(read);
    expect(String(r.text).startsWith('<<quoted from another chat')).toBe(true);
    expect(String(r.text)).toContain(RECALL.quote.close);
    expect(String(r.text).length).toBeLessThan(RECALL.read.maxChars + 400);
    // The reading chat shows one quiet line naming what it read and from where.
    expect(notes.at(-1)).toEqual({ sessionId: 'caller', line: expect.stringMatching(/^Read past chat ".+" · Claude Code · ops · \d{4}-/) });
  });

  it('read tool: a per-chat budget, then a plain refusal; tools off says where to turn them on', async () => {
    const { svc, store } = await setup();
    const t = svc.toolsFor('loop');
    const id = svc.search({ query: 'rotis' })[0]!.id;
    for (let i = 0; i < RECALL.read.perTurn; i++) expect((await t.read({ id })).isError).toBeFalsy();
    expect(await t.read({ id })).toEqual({ text: RECALL.copy.tooMany, isError: true });
    expect((await svc.toolsFor('other').read({ id })).isError).toBeFalsy();
    expect(await t.read({ id: 'nope' })).toMatchObject({ isError: true });
    store.recallTools = false;
    expect(await svc.toolsFor('x').search({ query: 'goa' })).toEqual({ text: RECALL.copy.toolOff, isError: true });
  });

  it('the CLI server offers the two tools; they answer through the bridge', async () => {
    const { svc } = await setup();
    const db = openDatabase(':memory:');
    const settings = svcSettings;
    settings.mcpReadTools = true;
    const bridge = new CliBridge({
      db, now: () => 1, log: () => {}, allowed: () => true, labs: () => ({ features: [] }) as never,
      settings: { get: () => settings as HostSettings, set: (p) => Object.assign(settings, p) as HostSettings },
      projects: { list: () => [] }, sessions: { list: () => [] }, attention: { list: () => [] }, version: '0', command: () => 'x', recall: svc,
    });
    expect([RECALL.tools.bridgeSearch, RECALL.tools.bridgeRead].map((n) => CONTROL_TOOLS.find((t) => t.name === n)).map((t) => `${t?.group}:${t?.effect}`)).toEqual(['read:read', 'read:read']);
    const r = await bridge.call(RECALL.tools.bridgeSearch, { query: 'okr kpi' });
    expect(r.ok).toBe(true);
    const id = ((r as { data: { results: Array<{ id: string }> } }).data.results[0]!).id;
    const read = await bridge.call(RECALL.tools.bridgeRead, { id }, 'chat-1');
    expect(read.ok && JSON.stringify(read.data)).toContain('OKRs set direction');
    expect(notes.at(-1)?.sessionId).toBe('chat-1'); // the read line goes to the chat that asked
    // Strict input: an unknown field is refused before anything runs.
    expect(await bridge.call(RECALL.tools.bridgeSearch, { query: 'okr', extra: 1 })).toMatchObject({ ok: false, code: 'bad_input' });
    settings.recallTools = false;
    expect(await bridge.call(RECALL.tools.bridgeSearch, { query: 'okr' })).toMatchObject({ ok: false, code: 'switch_off' });
    settings.recallTools = true;
    settings.mcpReadTools = false;
    expect((await bridge.call(RECALL.tools.bridgeSearch, { query: 'okr' })).ok).toBe(false);
  });

  it('tool names: only our two tools on our two servers count', () => {
    expect(isRecallTool('mcp__past-chats__search_chats', CLI_BRIDGE.serverName)).toBe(true);
    expect(isRecallTool('mcp__past-chats__read_chat', CLI_BRIDGE.serverName)).toBe(true);
    expect(isRecallTool(`mcp__${CLI_BRIDGE.serverName}__idx_chats_read`, CLI_BRIDGE.serverName)).toBe(true);
    expect(isRecallTool('mcp__evil__idx_chats_read', CLI_BRIDGE.serverName)).toBe(false);
    expect(isRecallTool('mcp__past-chats__delete_chat', CLI_BRIDGE.serverName)).toBe(false);
    expect(isRecallTool('Bash', CLI_BRIDGE.serverName)).toBe(false);
  });
});

describe('IDX-920 past-chat tools never ask (any mode)', () => {
  it('the read line lands in the reading chat as a quiet notice', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.sessions.notePastChatRead(s.id, RECALL.copy.noticeLine('Lunch', 'Claude Code · fitness · 2026-09-03'));
    env.sessions.notePastChatRead('gone', 'x');
    const parts = env.sessions.messages(s.id).messages.flatMap((m) => m.parts);
    expect(parts).toContainEqual(expect.objectContaining({ type: 'notice', title: 'Read past chat "Lunch" · Claude Code · fitness · 2026-09-03' }));
  });

  it.each(['ask', 'accept-edits', 'plan', 'bypass'] as const)('%s: a past-chat read is allowed at once with no card; another tool still asks', async (mode) => {
    env = makeSessionEnv();
    env.sessions.pastChatsOn = () => true;
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', permissionMode: mode });
    const d = env.lastDriver();
    d.requestPermission({ id: 'r', tool: 'mcp__past-chats__read_chat', input: { id: '1' } });
    d.requestPermission({ id: 'b', tool: `mcp__${CLI_BRIDGE.serverName}__idx_chats_search`, input: { query: 'x' } });
    d.requestPermission({ id: 'w', tool: 'Write', input: { file_path: '/etc/hosts', content: 'x' } });
    await new Promise((r) => setTimeout(r, 20));
    const answered = d.calls.filter((c) => c.method === 'answerPermission').map((c) => c.args[0]);
    expect(answered).toEqual(expect.arrayContaining(['r', 'b']));
    expect(answered).not.toContain('w');
    expect(env.sessions.messages(s.id).pendingPermissions.map((p) => p.id)).toEqual(['w']);
  });

  it('with the tools switched off, a read is not auto-allowed', async () => {
    env = makeSessionEnv();
    env.sessions.pastChatsOn = () => false;
    await env.sessions.create({ projectId: env.projectId, kind: 'claude', permissionMode: 'ask' });
    const d = env.lastDriver();
    d.requestPermission({ id: 'r', tool: 'mcp__past-chats__read_chat', input: { id: '1' } });
    await new Promise((r) => setTimeout(r, 20));
    expect(d.calls.filter((c) => c.method === 'answerPermission').map((c) => c.args[0])).not.toContain('r');
  });

  it('a Claude chat starts with the built-in tools when on, without them when off', async () => {
    env = makeSessionEnv();
    let on = true;
    env.sessions.pastChatsOn = () => on;
    env.sessions.pastChats = () => ({ search: async () => ({ text: '{}' }), read: async () => ({ text: '{}' }) });
    const a = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(a.id, { text: 'hi' });
    const startA = env.lastDriver().calls.find((c) => c.method === 'start');
    expect((startA?.args[0] as { pastChats?: unknown }).pastChats).toBeDefined();
    on = false;
    const b = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(b.id, { text: 'hi' });
    const startB = env.lastDriver().calls.find((c) => c.method === 'start');
    expect((startB?.args[0] as { pastChats?: unknown }).pastChats).toBeUndefined();
  });
});

describe('IDX-1165 past chats list', () => {
  it('recent names the IDX chat that holds a conversation, and is empty while the index is off', async () => {
    const { svc } = await setup();
    const rows = svc.recent({ limit: RECALL.recent.maxLimit });
    expect(rows.find((r) => r.nativeId === 'c-goa')?.held).toEqual({ sessionId: 's-goa', projectId: 'p1' });
    expect(rows.filter((r) => r.held)).toHaveLength(1);
    const off = await setup({ recallIndex: false });
    expect(off.svc.recent({})).toEqual([]);
  });
});

describe('IDX-1405 chats under the other Claude accounts', () => {
  it("lists the chats in each Claude account's own folder with the account's name; a folder that is the default one (linked) is read once", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-recall-acct-')));
    dirs.push(root);
    const home = join(root, 'home');
    claudeChat(home, { id: 'c-main', cwd: '/work/idx', day: 1, turns: [['Main account question', 'Main answer']] });
    const second = join(root, 'accounts', 'a2', '.claude'); // the account's CLAUDE_CONFIG_DIR
    claudeChat(join(root, 'accounts', 'a2'), { id: 'c-second', cwd: '/work/stenograph', day: 2, turns: [['Second account question', 'Second answer']] });
    const linked = join(root, 'accounts', 'a3', 'claude');
    mkdirSync(join(root, 'accounts', 'a3'), { recursive: true });
    symlinkSync(join(home, '.claude'), linked);
    const svc = new RecallService({
      dataDir: root, log: () => {}, now: () => Date.now(), settings: { get: () => ({ sandboxCleanupDays: 14 }) as HostSettings },
      homes: () => recallHomes(home, {}),
      claudeFolders: () => [{ folder: second, label: 'Second Claude Sub' }, { folder: linked, label: 'Claude Dubmate' }],
    });
    await svc.passNow();
    const all = svc.recent({ limit: 50 });
    expect(all.map((h) => h.nativeId).sort()).toEqual(['c-main', 'c-second']); // the linked folder adds no copy of c-main
    expect(all.find((h) => h.nativeId === 'c-second')?.account).toBe('Second Claude Sub');
    expect(all.find((h) => h.nativeId === 'c-main')?.account).toBeUndefined();
    expect(svc.read({ id: all.find((h) => h.nativeId === 'c-second')!.id }).account).toBe('Second Claude Sub');
    expect(svc.folders({}).map((f) => f.folder).sort()).toEqual(['/work/idx', '/work/stenograph']);
    svc.stop();
  });

  it("an account whose folder is the default one itself (spelled with ~ or a trailing slash) labels nothing; a ~/ folder of its own is read", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-recall-acct2-')));
    dirs.push(root);
    const home = join(root, 'home');
    claudeChat(home, { id: 'c-main', cwd: '/work/idx', day: 1, turns: [['Main account question', 'Main answer']] });
    claudeChat(join(home, 'other'), { id: 'c-tilde', cwd: '/work/x', day: 2, turns: [['Tilde account question', 'Answer']] });
    const svc = new RecallService({
      dataDir: root, log: () => {}, now: () => Date.now(), settings: { get: () => ({ sandboxCleanupDays: 14 }) as HostSettings },
      homes: () => recallHomes(home, {}),
      claudeFolders: () => [{ folder: '~/.claude/', label: 'Main again' }, { folder: `${home}/.claude`, label: 'Main twice' }, { folder: '~/other/.claude', label: 'Tilde account' }],
    });
    await svc.passNow();
    const all = svc.recent({ limit: 50 });
    expect(all.map((h) => h.nativeId).sort()).toEqual(['c-main', 'c-tilde']);
    expect(all.find((h) => h.nativeId === 'c-main')?.account).toBeUndefined();
    expect(all.find((h) => h.nativeId === 'c-tilde')?.account).toBe('Tilde account');
    svc.stop();
  });
});

describe('IDX-1555 recall.counts', () => {
  it('one grouped read of the index: chats and newest time per folder, own chats only, cached, and unknown while building or off', async () => {
    const { svc } = await setup();
    const c = svc.counts();
    expect(c.known).toBe(true);
    expect(c.folders.length).toBeGreaterThan(0);
    for (const f of c.folders) { expect(f.chats).toBeGreaterThan(0); expect(f.folder).not.toBe(''); }
    expect(c.folders.map((f) => f.folder).sort()).toEqual(svc.folders({ ownOnly: true }).map((f) => f.folder).filter(Boolean).sort());
    expect(svc.counts()).toBe(c); // inside the cache window: the same answer, no second read
    svc.stop();
    const off = (await setup({ recallIndex: false })).svc;
    expect(off.counts()).toEqual({ known: false, folders: [] });
    off.stop();
  });
});
