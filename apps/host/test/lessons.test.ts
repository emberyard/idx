import { LESSONS } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import type { Lesson } from '@idx/protocol/schemas';
import { LessonAddParams, LessonSearchParams } from '@idx/protocol/schemas';
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import { migrations } from '../src/db/database.js';
import { LessonsService } from '../src/lessons/lessons-service.js';

/** IDX-522: the lessons ledger on a real database. */
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';

describe('migration v41 (IDX-522)', () => {
  it('adds the lessons table and nothing else', () => {
    expect(migrations.length).toBeGreaterThanOrEqual(41); // later migrations only add after v41
    const db = new Database(':memory:');
    for (let v = 0; v < 40; v++) db.exec(migrations[v]!);
    const tables = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
    const before = tables();
    db.exec(migrations[40]!);
    expect(tables().filter((t) => !before.includes(t))).toEqual(['lessons']);
    expect(() => db.prepare("INSERT INTO lessons (id,title,symptom,fix,status,created_at,updated_at) VALUES ('a','t','s','f','bogus',1,1)").run()).toThrow();
    db.close();
  });
});

describe('LessonsService', () => {
  let db: Database.Database;
  let on = true;
  let t = 1_000;
  let events: Lesson[];
  let svc: LessonsService;
  const add = (over: Partial<LessonAddParams> = {}) => svc.add(LessonAddParams.parse({ title: 'Port already in use', symptom: 'EADDRINUSE on 3000', fix: 'Kill the old dev server', ...over }));
  beforeEach(() => {
    db = new Database(':memory:');
    for (const m of migrations) db.exec(m);
    on = true; t = 1_000; events = [];
    svc = new LessonsService({ db, now: () => (t += 10), allowed: () => on, changed: (l) => events.push(l) });
  });

  it('saves a lesson as active with its evidence, project and CLI', () => {
    const l = add({ projectId: P1, cli: 'claude', sessionId: 's1', evidence: [{ kind: 'message', label: 'The answer', ref: 'm1' }] });
    expect(l).toMatchObject({ status: 'active', projectId: P1, cli: 'claude', sessionId: 's1', byId: null, evidence: [{ kind: 'message', ref: 'm1' }] });
    expect(events).toHaveLength(1);
  });

  it('searches by every word, case-insensitively, in title, symptom or fix; wildcard characters are literal', () => {
    add();
    add({ title: 'Flaky 100% test', symptom: 'passes alone', fix: 'seed the clock' });
    expect(svc.search({ query: 'EADDRINUSE kill' })).toHaveLength(1);
    expect(svc.search({ query: 'eaddrinuse clock' })).toHaveLength(0);
    expect(svc.search({ query: '100%' })).toHaveLength(1);
    expect(svc.search({ query: '%' })).toHaveLength(1);
    expect(svc.search({ query: '_' })).toHaveLength(0);
    expect(svc.search({})).toHaveLength(2);
  });

  it('filters by project, CLI and status, and lists active before the rest', () => {
    const a = add({ projectId: P1, cli: 'claude' });
    add({ projectId: P2, cli: 'gemini', title: 'Other' });
    svc.setStatus({ id: a.id, status: 'false' });
    expect(svc.search({ projectId: P1 }).map((l) => l.id)).toEqual([a.id]);
    expect(svc.search({ cli: 'gemini' })).toHaveLength(1);
    expect(svc.search({ status: 'false' }).map((l) => l.id)).toEqual([a.id]);
    expect(svc.search({}).map((l) => l.status)).toEqual(['active', 'false']);
  });

  it('a newer lesson that contradicts an active one disputes it; settled ones are left alone', () => {
    const old = add();
    const gone = add({ title: 'Settled' });
    svc.setStatus({ id: gone.id, status: 'superseded' });
    const newer = add({ title: 'Actually it is a zombie process', contradicts: [old.id, gone.id] });
    expect(svc.search({ status: 'disputed' }).map((l) => [l.id, l.byId])).toEqual([[old.id, newer.id]]);
    expect(svc.search({ status: 'superseded' })[0]!.id).toBe(gone.id);
    expect(newer.status).toBe('active');
  });

  it('refuses an unknown contradicted lesson without saving anything', () => {
    expect(() => add({ contradicts: ['nope'] })).toThrow(expect.objectContaining({ code: RpcErrorCode.NotFound }));
    expect(db.prepare('SELECT COUNT(*) AS n FROM lessons').get()).toEqual({ n: 0 });
  });

  it('superseded keeps the replacement; going back to active clears it; a lesson cannot replace itself', () => {
    const a = add();
    const b = add({ title: 'Better' });
    expect(svc.setStatus({ id: a.id, status: 'superseded', byId: b.id })).toMatchObject({ status: 'superseded', byId: b.id });
    expect(svc.setStatus({ id: a.id, status: 'active' })).toMatchObject({ status: 'active', byId: null });
    expect(() => svc.setStatus({ id: a.id, status: 'superseded', byId: a.id })).toThrow(expect.objectContaining({ code: RpcErrorCode.InvalidParams }));
  });

  it('update edits text only, keeps status, and there is no way to delete', () => {
    const a = add();
    const u = svc.update({ id: a.id, fix: 'Run lsof -i :3000' });
    expect(u).toMatchObject({ fix: 'Run lsof -i :3000', title: a.title, status: 'active' });
    expect(Object.getOwnPropertyNames(LessonsService.prototype).filter((n) => /delete|remove|drop/i.test(n))).toEqual([]);
  });

  it('Off stops every call at once and keeps the data; On again shows it', () => {
    const a = add();
    on = false;
    for (const f of [() => svc.search({}), () => add(), () => svc.setStatus({ id: a.id, status: 'false' })]) expect(f).toThrow(expect.objectContaining({ code: RpcErrorCode.Conflict }));
    expect((db.prepare('SELECT COUNT(*) AS n FROM lessons').get() as { n: number }).n).toBe(1);
    on = true;
    expect(svc.search({})).toHaveLength(1);
  });

  it('validates input shapes', () => {
    expect(() => LessonAddParams.parse({ title: '', symptom: 's', fix: 'f' })).toThrow();
    expect(() => LessonAddParams.parse({ title: 't', symptom: 's', fix: 'f', extra: 1 })).toThrow();
    expect(() => LessonAddParams.parse({ title: 't'.repeat(LESSONS.limits.title + 1), symptom: 's', fix: 'f' })).toThrow();
    expect(() => LessonSearchParams.parse({ limit: LESSONS.limits.listMax + 1 })).toThrow();
  });
});
