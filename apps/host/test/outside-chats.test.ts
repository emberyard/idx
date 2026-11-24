import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LABS, OUTSIDE_CHATS } from '@idx/protocol/config';
import { OutsideList } from '@idx/protocol/schemas';
import { LabsService } from '../src/labs/labs-service.js';
import { OutsideChatsService, outsideKey, parseOutsideKey } from '../src/outside/outside-service.js';
import { cursorSlug, listAgy, listCursor, listGemini, listGrok, parseCursor, parseGemini, parseGrok, type StoreHomes } from '../src/outside/stores.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';
import { IDS, WORDS, writeOutsideFixture } from '../../../scripts/live/outside-fixture.mjs';

/**
 * IDX-716 Chats started elsewhere. Every store is a hand-written fixture in the shape each CLI writes (scripts/live/outside-fixture.mjs),
 * under a scratch home; Claude Code goes through the real Agent SDK reading `$CLAUDE_CONFIG_DIR` (the scratch `.claude`).
 */

let env: SessionEnv;
let home: string;
let homes: StoreHomes;
let labs: LabsService;
let svc: OutsideChatsService;

/** Every file under a folder with its size and mtime: the stores must be byte-for-byte untouched by anything here. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const n of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, n.name);
      if (n.isDirectory()) walk(p);
      else { const s = statSync(p); out[p] = `${s.size}:${s.mtimeMs}:${readFileSync(p).toString('base64').length}`; }
    }
  };
  walk(dir);
  return out;
}

beforeEach(() => {
  env = makeSessionEnv();
  home = join(env.root, 'home');
  writeOutsideFixture(home, env.root);
  process.env.CLAUDE_CONFIG_DIR = join(home, '.claude');
  homes = { home, grokHome: join(home, '.grok'), cursorHome: join(home, '.cursor'), kimiHome: join(home, '.kimi-code'), opencodeHome: join(home, '.opencode'), geminiHome: home };
  labs = new LabsService({ db: env.deps.db, log: () => undefined });
  labs.set({ id: OUTSIDE_CHATS.labId, state: 'off' });
  svc = new OutsideChatsService({ db: env.deps.db, log: () => undefined, now: env.deps.now, projects: env.projects, sessions: env.sessions, search: env.sessions.searchIndex(), labs, homes: () => homes });
});

afterEach(() => {
  svc.stop();
  delete process.env.CLAUDE_CONFIG_DIR;
  env.cleanup();
});

const allow = (): void => { labs.set({ id: OUTSIDE_CHATS.labId, state: 'limited', projects: [env.projectId] }); };

describe('store readers (fixture shapes)', () => {
  it('Gemini: projects.json slug, header id, user + gemini records', async () => {
    const [g] = await listGemini(homes, env.root);
    expect(g).toMatchObject({ cli: 'gemini', nativeId: IDS.gemini, readable: true });
    const said = (await parseGemini(g!.file)).messages.map((m) => m.parts.find((p) => p.type === 'text'));
    expect(JSON.stringify(said)).toContain(WORDS.gemini);
  });

  it('Grok: summary title and count, the <user_query> prompt only (context rows dropped)', async () => {
    const [k] = await listGrok(homes, env.root);
    expect(k).toMatchObject({ cli: 'grok', nativeId: IDS.grok, title: 'Retry budget for the uploader', storeCount: 2 });
    const msgs = (await parseGrok(k!.file)).messages;
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(JSON.stringify(msgs[0])).toContain(WORDS.grok);
    expect(JSON.stringify(msgs)).not.toContain('fixture context');
  });

  it('Cursor: name from store.db, text from the transcript, a chat with no transcript is listed but not readable', async () => {
    const rows = await listCursor(homes, env.root);
    expect(rows.map((r) => [r.nativeId, r.title, r.readable])).toEqual([[IDS.cursor, 'Migration order', true], [IDS.cursorNoTranscript, 'Old Cursor chat', false]]);
    const msgs = (await parseCursor(rows[0]!.file!)).messages;
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(msgs[0]!.parts).toEqual([{ type: 'text', text: `Check the ${WORDS.cursor}` }]);
    expect(msgs[1]!.parts.map((p) => p.type)).toEqual(['text', 'tool_use']);
    expect(cursorSlug('/Users/me/Library/Application Support/x.y_z')).toBe('Users-me-Library-Application-Support-x-y-z');
  });

  it('Antigravity: only this folder\'s conversations, title + preview + steps, never readable text', async () => {
    const rows = await listAgy(homes, env.root);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ cli: 'antigravity', nativeId: IDS.agy, storeCount: 7, countUnit: 'steps', readable: false });
  });

  it('a missing store lists nothing (no throw)', async () => {
    const empty = { home: join(env.root, 'nobody'), grokHome: join(env.root, 'nobody/.grok'), cursorHome: join(env.root, 'nobody/.cursor'), kimiHome: join(env.root, 'nobody/.kimi-code'), opencodeHome: join(env.root, 'nobody/.opencode'), geminiHome: join(env.root, 'nobody') };
    expect([await listGemini(empty, env.root), await listGrok(empty, env.root), await listCursor(empty, env.root), await listAgy(empty, env.root)]).toEqual([[], [], [], []]);
  });
});

describe('OutsideChatsService', () => {
  it('Labs Limited without this project: only Claude Code chats (as before), nothing indexed', async () => {
    const list = await svc.list(env.projectId);
    expect(OutsideList.parse(list)).toBeTruthy();
    expect(list.allowed).toBe(false);
    expect(list.chats.map((c) => c.cli)).toEqual(['claude']);
    env.sessions.searchIndex().fillAll();
    expect(svc.withHits(WORDS.claude.split(' ')[0]!, [], 10)).toEqual([]);
  });

  it('allowed: all five CLIs, newest first, with counts; nothing in any store changed', async () => {
    const before = snapshot(home);
    allow();
    const list = await svc.list(env.projectId);
    expect(list.allowed).toBe(true);
    expect(list.chats.map((c) => [c.cli, c.nativeId])).toEqual([
      ['claude', IDS.claude], ['gemini', IDS.gemini], ['grok', IDS.grok], ['cursor', IDS.cursor], ['antigravity', IDS.agy], ['cursor', IDS.cursorNoTranscript],
    ]);
    const by = Object.fromEntries(list.chats.map((c) => [c.nativeId, c]));
    expect(by[IDS.claude]).toMatchObject({ count: 4, countUnit: 'messages', readable: true });
    expect(by[IDS.gemini]).toMatchObject({ count: 2, title: expect.stringContaining('HERON-31') });
    expect(by[IDS.grok]).toMatchObject({ count: 2, title: 'Retry budget for the uploader' });
    expect(by[IDS.agy]).toMatchObject({ count: 7, countUnit: 'steps', readable: false });
    expect(by[IDS.cursorNoTranscript]).toMatchObject({ count: null, readable: false });
    expect(list.unreadable).toEqual([]);
    expect(snapshot(home)).toEqual(before);
  });

  it('preview is read-only text; Antigravity says it cannot read the messages', async () => {
    allow();
    const p = await svc.preview({ projectId: env.projectId, cli: 'cursor', nativeId: IDS.cursor });
    expect(p.messages).toEqual([{ role: 'user', text: `Check the ${WORDS.cursor}` }, { role: 'assistant', text: 'v3 must run before v4.' }]);
    const a = await svc.preview({ projectId: env.projectId, cli: 'antigravity', nativeId: IDS.agy });
    expect(a).toMatchObject({ readable: false, messages: [], note: 'Generated sitemap.xml from the routes' });
  });

  it('a non-Claude chat cannot be opened or previewed while the switch does not allow the project', async () => {
    await expect(svc.preview({ projectId: env.projectId, cli: 'grok', nativeId: IDS.grok })).rejects.toThrow(/Labs/);
    await expect(svc.open({ projectId: env.projectId, cli: 'grok', nativeId: IDS.grok })).rejects.toThrow(/Labs/);
  });

  it('Open here: one chat per CLI with the native id and history; listed no more; a second open returns the same chat', async () => {
    allow();
    const g = await svc.open({ projectId: env.projectId, cli: 'gemini', nativeId: IDS.gemini });
    expect(g).toMatchObject({ kind: 'gemini', profileId: 'gemini', providerSessionId: `gemini:${IDS.gemini}`, status: 'idle' });
    // IDX-1405: Gemini keeps no title: the chat takes its first prompt (as the list shows it), never "New chat".
    expect(g.title).toBe(`Why is the ${WORDS.gemini} off?`);
    const k = await svc.open({ projectId: env.projectId, cli: 'grok', nativeId: IDS.grok });
    expect(k).toMatchObject({ kind: 'grok', profileId: 'grok', providerSessionId: IDS.grok, title: 'Retry budget for the uploader' });
    const c = await svc.open({ projectId: env.projectId, cli: 'cursor', nativeId: IDS.cursor });
    expect(c).toMatchObject({ kind: 'cursor', profileId: 'cursor', providerSessionId: IDS.cursor });
    const a = await svc.open({ projectId: env.projectId, cli: 'antigravity', nativeId: IDS.agy });
    expect(a).toMatchObject({ kind: 'gemini', profileId: 'antigravity', providerSessionId: `agy:${IDS.agy}` });
    const cl = await svc.open({ projectId: env.projectId, cli: 'claude', nativeId: IDS.claude });
    expect(cl).toMatchObject({ kind: 'claude', providerSessionId: IDS.claude });
    // History came along (text the next send continues from).
    expect(JSON.stringify(env.sessions.messages(c.id).messages)).toContain(WORDS.cursor);
    expect(JSON.stringify(env.sessions.messages(k.id).messages)).toContain(WORDS.grok);
    expect(JSON.stringify(env.sessions.messages(cl.id).messages)).toContain(WORDS.claude);
    // Gone from the list; opening again returns the same chat (no duplicate).
    const after = await svc.list(env.projectId, { refresh: true });
    expect(after.chats.map((x) => x.nativeId)).toEqual([IDS.cursorNoTranscript]);
    expect((await svc.open({ projectId: env.projectId, cli: 'grok', nativeId: IDS.grok })).id).toBe(k.id);
  });

  it('hide / show again, per project, nothing deleted', async () => {
    allow();
    await svc.list(env.projectId);
    await svc.hide({ projectId: env.projectId, cli: 'grok', nativeId: IDS.grok, hidden: true });
    let list = await svc.list(env.projectId);
    expect(list.chats.some((c) => c.nativeId === IDS.grok)).toBe(false);
    expect(list.hiddenCount).toBe(1);
    expect((await svc.list(env.projectId, { includeHidden: true })).chats.find((c) => c.nativeId === IDS.grok)?.hidden).toBe(true);
    await svc.hide({ projectId: env.projectId, cli: 'grok', nativeId: IDS.grok, hidden: false });
    list = await svc.list(env.projectId);
    expect(list.chats.some((c) => c.nativeId === IDS.grok)).toBe(true);
    expect(list.hiddenCount).toBe(0);
  });

  it('⌘K: outside text is searchable with a source tag, filtered by cli:, gone after Open, Hide or the switch going Off, back after a Rebuild', async () => {
    allow();
    env.sessions.searchIndex().fillAll();
    await svc.list(env.projectId);
    const hits = svc.withHits('KESTREL', [], 10);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ projectId: env.projectId, cli: 'cursor', outside: { cli: 'cursor', nativeId: IDS.cursor, title: 'Migration order' } });
    expect(parseOutsideKey(hits[0]!.sessionId)).toEqual({ projectId: env.projectId, cli: 'cursor', nativeId: IDS.cursor });
    expect(svc.withHits('MARTIN', [], 10)[0]?.outside?.cli).toBe('antigravity'); // title + preview are indexed for Antigravity
    expect(svc.withHits('KESTREL cli:grok', [], 10)).toEqual([]);
    expect(svc.withHits('OSPREY cli:grok', [], 10)).toHaveLength(1);
    // IDX's own count of indexed messages is not inflated by outside rows.
    expect(env.sessions.searchIndex().status().indexed).toBe(0);
    await svc.hide({ projectId: env.projectId, cli: 'grok', nativeId: IDS.grok, hidden: true });
    expect(svc.withHits('OSPREY', [], 10)).toEqual([]);
    await svc.open({ projectId: env.projectId, cli: 'cursor', nativeId: IDS.cursor });
    expect(svc.withHits('KESTREL', [], 10).filter((h) => h.outside)).toEqual([]);
    // Rebuild empties the index; the next list puts the outside rows back.
    env.sessions.searchIndex().rebuild();
    env.sessions.searchIndex().fillAll();
    expect(svc.withHits('HERON', [], 10)).toEqual([]);
    await svc.list(env.projectId, { refresh: true });
    expect(svc.withHits('HERON', [], 10)).toHaveLength(1);
    // The switch Off for this project: its rows leave the index at once.
    labs.set({ id: OUTSIDE_CHATS.labId, state: 'off' });
    expect(svc.withHits('HERON', [], 10)).toEqual([]);
    expect(env.deps.db.prepare("SELECT COUNT(*) AS n FROM chat_fts WHERE session_id LIKE 'outside|%'").get()).toEqual({ n: 0 });
  });

  it('a damaged store says "can\'t read <CLI> history" and the others still list', async () => {
    allow();
    writeFileSync(join(home, '.gemini', 'antigravity-cli', 'conversation_summaries.db'), 'not a database');
    const list = await svc.list(env.projectId);
    expect(list.unreadable).toEqual([{ cli: 'antigravity', reason: expect.stringMatching(/^Can't read Antigravity history/) }]);
    expect(list.chats.length).toBe(5);
  });

  it('the background pass reads only allowed projects and keeps the index current', async () => {
    env.sessions.searchIndex().fillAll();
    await svc.pass();
    expect(svc.withHits('HERON', [], 10)).toEqual([]);
    allow();
    await svc.pass();
    expect(svc.withHits('HERON', [], 10)).toHaveLength(1);
  });

  it('registry: one Labs row, ships Limited by project; index keys round-trip', () => {
    const row = LABS.features.find((f) => f.id === OUTSIDE_CHATS.labId);
    expect(row).toMatchObject({ ships: 'on', limited: { kind: 'projects' }, name: 'Chats started elsewhere' });
    const k = outsideKey('p', 'grok', 'a|b');
    expect(parseOutsideKey(k)).toEqual({ projectId: 'p', cli: 'grok', nativeId: 'a|b' });
    expect(parseOutsideKey('session-1')).toBeUndefined();
  });
});
