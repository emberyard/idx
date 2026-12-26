import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { SMART_TITLES } from '@idx/protocol/config';
import type { Message } from '@idx/protocol/schemas';
import { migrate, migrations, openDatabase } from '../src/db/database.js';
import { seedProject, sessionFixture } from './helpers.js';
import { SessionStore } from '../src/sessions/session-store.js';
import { SmartTitles, chooseTitle, decideUpdate, mergeSmart, parseProposal, rollingInput } from '../src/sessions/smart-title.js';

const answer = JSON.stringify({
  title: 'Quiet sidebar labels',
  summary: 'The sidebar should stay calm.\nLabels stay rule-based.\nLast decision: model tags are extra chips.',
  tags: ['sidebar', 'labels'],
});

function msg(id: string, role: 'user' | 'assistant', text: string, ts: number): Message {
  return { id, sessionId: 's1', role, parts: [{ type: 'text', text }], ts };
}

function harness(engine: 'off' | 'local' = 'local', reply: string | null | Error = answer) {
  const db = openDatabase(':memory:');
  seedProject(db);
  const store = new SessionStore(db);
  store.insertSession(sessionFixture({ lastActivityAt: 10_000, lastEventAt: 10_000, titleSource: 'auto-local', title: 'New session' }));
  let now = 20_000;
  const seen: string[] = [];
  const smart = new SmartTitles({
    now: () => now,
    engine: () => engine,
    complete: async (input) => {
      seen.push(input);
      if (reply instanceof Error) throw reply;
      return reply;
    },
    getSession: (id) => store.getSession(id),
    messagesSince: (id, after) => store.messagesSince(id, after),
    save: (id, value) => store.updateSession(id, { smart: value }),
    index: (id, text, ts) => store.search.indexSmart(id, text, ts),
    dailyCount: (since) => (db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE json_extract(smart, '$.updatedAt') >= ?").get(since) as { n: number }).n,
    log: () => undefined,
  });
  return { db, store, smart, seen, setNow: (n: number) => { now = n; } };
}

describe('short names (IDX-1766)', () => {
  it('cleans the model title before saving', () => {
    const p = parseProposal(JSON.stringify({ title: 'Higgsfield playground: AI video tests, UGC ads', summary: 'Now: testing video.', tags: ['video', 'tests'] }))!;
    const m = mergeSmart(undefined, p, 'auto-local', 5, 5);
    expect(m?.title).toBe('Higgsfield playground');
    expect(p.summary.startsWith('Now:')).toBe(true);
  });
  it('keeps the current name on the same topic, renames on a new one, never touches a typed name', () => {
    expect(chooseTitle('Higgsfield video tests', 'Higgsfield video ads', 'auto-local')).toBe('Higgsfield video tests');
    expect(chooseTitle('Higgsfield video tests', 'IDX release 0.1.100', 'auto-local')).toBe('IDX release 0.1.100');
    expect(chooseTitle('Higgsfield video tests', 'IDX release 0.1.100', 'user')).toBeUndefined();
  });
  it('a bad or generic proposal leaves the old name; an old long name is replaced', () => {
    expect(chooseTitle('Venice refusal bug', 'Fix bug', 'auto-local')).toBe('Venice refusal bug');
    expect(chooseTitle('Venice refusal bug', 'Refactor', 'auto-local')).toBe('Venice refusal bug');
    const long = 'Higgsfield playground: AI video tests, UGC ads, Kling 4.5 stories';
    expect(chooseTitle(long, 'Higgsfield video tests', 'auto-local')).toBe('Higgsfield video tests');
  });
  it('asks for short names', () => {
    expect(SMART_TITLES.copy.promptAsk).toContain('2 to 5 words');
    expect(SMART_TITLES.copy.promptAsk).toContain('Now: ');
    expect(SMART_TITLES.titleMax).toBeLessThanOrEqual(30);
  });
});

describe('smart titles', () => {
  it('stays idle and off, and a user title is never replaced', async () => {
    expect(decideUpdate({ engine: 'off', onDemand: false, active: true, assistantTurns: 9, sinceLastMs: null, dailyCount: 0, busy: false })).toBe('off');
    expect(decideUpdate({ engine: 'local', onDemand: false, active: false, assistantTurns: 9, sinceLastMs: null, dailyCount: 0, busy: false })).toBe('idle');
    const idle = harness();
    idle.store.updateSession('s1', { lastActivityAt: 1, lastEventAt: 1, status: 'idle' });
    idle.store.upsertMessage(msg('a', 'assistant', 'old work', 2));
    idle.smart.note('s1');
    expect(idle.seen).toEqual([]);
    const named = mergeSmart(undefined, parseProposal(answer)!, 'user', 5, 5);
    expect(named?.title).toBeUndefined();
    expect(named?.summary).toContain('sidebar');
  });

  it('sends only the new turns plus the previous summary, and keeps a better title', async () => {
    const h = harness();
    h.store.upsertMessage(msg('u1', 'user', 'FIRST-ASK about the sidebar', 11));
    for (let i = 0; i < SMART_TITLES.turnsBeforeUpdate; i++) h.store.upsertMessage(msg(`a${i}`, 'assistant', `reply ${i} about chips`, 12 + i));
    h.smart.note('s1');
    await new Promise((r) => setTimeout(r, 30));
    const first = h.store.getSession('s1');
    expect(first?.smart?.title).toBe('Quiet sidebar labels');
    expect(first?.title).toBe('New session');
    expect(h.seen[0]).toContain('FIRST-ASK');
    expect(h.seen[0]).not.toContain('Previous summary');
    const found = h.store.search.search('rule-based', { limit: 5 });
    expect(found.some((hit) => hit.snippet.toLowerCase().includes('rule'))).toBe(true);

    h.store.upsertMessage(msg('u2', 'user', 'SECOND-ASK only the delta', 30));
    h.store.upsertMessage(msg('a9', 'assistant', 'delta reply', 31));
    h.setNow(h.store.getSession('s1')!.smart!.updatedAt + SMART_TITLES.minIntervalMs);
    const again = JSON.stringify({ title: 'Fix bug', summary: 'Now the chips filter.\nStill on the sidebar.\nLast decision: keep the typed name.', tags: ['chips', 'filter'] });
    h.seen.length = 0;
    const saved = await new SmartTitles({
      now: () => h.store.getSession('s1')!.smart!.updatedAt + SMART_TITLES.minIntervalMs,
      engine: () => 'local',
      complete: async (input) => { h.seen.push(input); return again; },
      getSession: (id) => h.store.getSession(id),
      messagesSince: (id, after) => h.store.messagesSince(id, after),
      save: (id, value) => h.store.updateSession(id, { smart: value }),
      index: () => undefined,
      dailyCount: () => 0,
      log: () => undefined,
    }).summarise('s1');
    expect(h.seen[0]).toContain('Previous summary');
    expect(h.seen[0]).toContain('SECOND-ASK');
    expect(h.seen[0]).not.toContain('FIRST-ASK');
    expect(saved.session?.smart?.title).toBe('Quiet sidebar labels');
    expect(saved.session?.smart?.history?.[0]?.title).toBe('Quiet sidebar labels');
    expect(rollingInput('old', []).length).toBeLessThan(SMART_TITLES.maxInputChars);
  });

  // Ticket 1384: no Ollama, a server with no suitable model, or a model that fails or runs past its time: the engine answers null (or throws).
  it('an engine that gives nothing is asked once, then rests: not once per reply, never blocking; asking by hand still runs', async () => {
    for (const reply of [null, new Error('timed out')] as const) {
      const h = harness('local', reply);
      h.store.upsertMessage(msg('u1', 'user', 'ask about the sidebar labels', 11));
      for (let i = 0; i < SMART_TITLES.turnsBeforeUpdate; i++) h.store.upsertMessage(msg(`a${i}`, 'assistant', `reply ${i}`, 12 + i));
      h.smart.note('s1');
      await new Promise((r) => setTimeout(r, 20));
      expect(h.seen).toHaveLength(1);
      // More replies arrive in the same active chat: each would have asked the engine again.
      for (let i = 0; i < 5; i++) { h.store.upsertMessage(msg(`b${i}`, 'assistant', `more ${i}`, 30 + i)); h.smart.note('s1'); }
      await new Promise((r) => setTimeout(r, 20));
      expect(h.seen).toHaveLength(1);
      expect(h.store.getSession('s1')?.smart).toBeUndefined();
      expect((await h.smart.summarise('s1')).status).toBe('failed');
      expect(h.seen).toHaveLength(2);
      // After the rest the next reply asks once more.
      h.setNow(20_000 + SMART_TITLES.failureRestMs + 1);
      h.store.upsertMessage(msg('c0', 'assistant', 'later', 40));
      h.smart.note('s1');
      await new Promise((r) => setTimeout(r, 20));
      expect(h.seen).toHaveLength(3);
      h.smart.dispose();
    }
  });

  it('stops at the daily cap and writes nothing when the engine fails', async () => {
    expect(decideUpdate({ engine: 'local', onDemand: true, active: false, assistantTurns: 0, sinceLastMs: 0, dailyCount: SMART_TITLES.dailyCap, busy: false })).toBe('capped');
    const h = harness('local', new Error('down'));
    h.store.upsertMessage(msg('u', 'user', 'hello there from the chat', 11));
    const failed = await h.smart.summarise('s1');
    expect(failed.status).toBe('failed');
    expect(h.store.getSession('s1')?.smart).toBeUndefined();
    const off = harness('off');
    off.store.upsertMessage(msg('u', 'user', 'hello there from the chat', 11));
    expect((await off.smart.summarise('s1')).status).toBe('off');
  });

  it('adds the smart column on a copy and leaves the fixture row', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-smart-'));
    const file = join(dir, 'idx.db');
    const db = new Database(file);
    db.pragma('foreign_keys = OFF');
    for (let v = 0; v < migrations.length - 1; v++) db.exec(migrations[v]!);
    db.pragma(`user_version = ${migrations.length - 1}`);
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'P', '/tmp/p', 'repo', 1, 1)").run();
    db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s1', 'p1', 'personal', 'claude', 'Kept title', 'idle', 1, 1, 1)").run();
    db.close();
    const copy = join(dir, 'copy.db');
    copyFileSync(file, copy);
    const live = new Database(copy);
    expect(migrate(live)).toBe(migrations.length);
    const row = live.prepare('SELECT title, smart FROM sessions WHERE id = ?').get('s1') as { title: string; smart: null };
    expect(row).toEqual({ title: 'Kept title', smart: null });
    live.close();
    const original = new Database(file);
    expect(original.pragma('user_version', { simple: true })).toBe(migrations.length - 1);
    original.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('ticket 1383: the unset engine', () => {
  it('is the default engine in the app, and off in test runs and the hidden live scripts', async () => {
    const { smartTitleDefault } = await import('../src/sessions/session-service.js');
    expect(smartTitleDefault({})).toBe(SMART_TITLES.defaultEngine);
    expect(smartTitleDefault({ VITEST: 'true' })).toBe('off');
    expect(smartTitleDefault({ IDX_PHONE_DEFAULT_OFF: '1' })).toBe('off');
  });
});
