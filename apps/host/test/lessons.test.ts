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
    expect(migrations.length).toBeGreaterThanOrEqual(41); // this test's own migration exists; the total and the order are held by the fingerprint fixture and db.test.ts
    const db = new Database(':memory:');
    for (let v = 0; v < 40; v++) db.exec(migrations[v]!);
    const tables = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
    const before = tables();
    db.exec(migrations[40]!);
    expect(tables().filter((t) => !before.includes(t))).toEqual(['lessons']);
    // v47 only adds the tags column; rows saved before it read as no tags.
    db.prepare("INSERT INTO lessons (id,title,symptom,fix,status,created_at,updated_at) VALUES ('old','t','s','f','active',1,1)").run();
    for (let v = 41; v < migrations.length; v++) db.exec(migrations[v]!);
    expect(db.prepare("SELECT tags FROM lessons WHERE id = 'old'").get()).toEqual({ tags: '[]' });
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

  it('searches ranked, case-insensitively, in title, text and tags; a word that is not there finds nothing', () => {
    const a = add();
    add({ title: 'Flaky 100% test', symptom: 'passes alone', fix: 'seed the clock' });
    expect(svc.search({ query: 'EADDRINUSE kill' }).map((l) => l.id)).toEqual([a.id]);
    expect(svc.search({ query: 'eaddrinuse clock' })).toHaveLength(2); // any word counts; the ranking puts the better match first
    expect(svc.search({ query: '100%' })).toHaveLength(1);
    expect(svc.search({ query: '%' })).toHaveLength(0); // no usable word
    expect(svc.search({ query: 'zzzz' })).toHaveLength(0);
    expect(svc.search({})).toHaveLength(2);
  });

  it('ranks the better match first: a word in the title beats one in the text, a tag counts, and a word that begins another counts', () => {
    const inText = add({ title: 'Build is slow', symptom: 'the docker layer cache is cold', fix: 'warm it' });
    const inTitle = add({ title: 'Docker cache miss', symptom: 'every build starts over', fix: 'pin the base image' });
    const tagged = add({ title: 'CI minutes', symptom: 'runs take long', fix: 'split the job', tags: ['docker'] });
    const ids = svc.search({ query: 'docker' }).map((l) => l.id);
    expect(ids.slice(0, 3)).toEqual([inTitle.id, tagged.id, inText.id]);
    expect(svc.search({ query: 'dock' }).map((l) => l.id)).toContain(inTitle.id); // prefix
  });

  it('a newer lesson ranks a little higher, and a false or superseded one ranks lower', () => {
    const old = add({ title: 'Cache key', symptom: 'stale cache', fix: 'hash the lockfile' });
    t += 90 * 86_400_000;
    const fresh = add({ title: 'Cache key', symptom: 'stale cache', fix: 'hash the lockfile' });
    expect(svc.search({ query: 'cache' }).map((l) => l.id)).toEqual([fresh.id, old.id]);
    svc.setStatus({ id: fresh.id, status: 'false' });
    expect(svc.search({ query: 'cache' }).map((l) => l.id)).toEqual([old.id, fresh.id]);
  });

  it('keeps tags (trimmed, no repeats) and update can change them', () => {
    const l = add({ tags: [' docker ', 'Docker', 'ci'] });
    expect(l.tags).toEqual(['docker', 'ci']);
    expect(svc.update({ id: l.id, tags: ['mac'] }).tags).toEqual(['mac']);
    expect(svc.update({ id: l.id, fix: 'x' }).tags).toEqual(['mac']);
  });

  it('check flags saved lessons that say the opposite about the same subject, only in the same project or no project, and changes nothing', () => {
    const a = add({ title: 'Cache for the build', symptom: 'build is slow without a cache', fix: 'Enable the cache for the build', projectId: P1 });
    add({ title: 'Cache for the build', symptom: 'build is slow without a cache', fix: 'Disable the cache for the build', projectId: P2 });
    add({ title: 'Unrelated', symptom: 'printer jammed', fix: 'Disable the tray' });
    const hits = svc.check({ title: 'Cache for the build', symptom: 'the build cache gives stale output', fix: 'Disable the cache for the build', projectId: P1 });
    expect(hits.map((h) => h.lesson.id)).toEqual([a.id]);
    expect(hits[0]).toMatchObject({ kind: 'words', words: ['disabl', 'enabl'] });
    expect(svc.search({ status: 'active' })).toHaveLength(3);
  });

  it('check ignores settled lessons and agreeing ones', () => {
    const a = add({ title: 'Cache for the build', symptom: 'build is slow without a cache', fix: 'Enable the cache for the build' });
    expect(svc.check({ title: 'Cache for the build', symptom: 'build slow without cache', fix: 'Enable the build cache' })).toHaveLength(0);
    svc.setStatus({ id: a.id, status: 'superseded' });
    expect(svc.check({ title: 'Cache for the build', symptom: 'build is slow without a cache', fix: 'Disable the cache for the build' })).toHaveLength(0);
  });

  it('supersedes marks active and disputed lessons superseded, pointing at the new one, and deletes nothing', () => {
    const a = add();
    const b = add({ title: 'Other' });
    svc.setStatus({ id: b.id, status: 'disputed', byId: a.id });
    const n = add({ title: 'Better answer', supersedes: [a.id, b.id] });
    expect(svc.search({ status: 'superseded' }).map((l) => [l.id, l.byId]).sort()).toEqual([[a.id, n.id], [b.id, n.id]].sort());
    expect(db.prepare('SELECT COUNT(*) AS n FROM lessons').get()).toEqual({ n: 3 });
    expect(() => add({ supersedes: ['nope'] })).toThrow(expect.objectContaining({ code: RpcErrorCode.NotFound }));
  });

  it('context returns the best active lessons for the words and project as text, never a settled one, and sends nothing', () => {
    const a = add({ title: 'Port already in use', fix: 'Kill the old dev server with lsof', projectId: P1, evidence: [{ kind: 'file', label: 'server.ts', ref: 'src/server.ts' }, { kind: 'message', label: 'The answer', ref: 'm1' }] });
    const b = add({ title: 'Port clash on 8080', symptom: 'EADDRINUSE', fix: 'Use another port', projectId: P1 });
    svc.setStatus({ id: b.id, status: 'false' });
    add({ title: 'Port in another project', fix: 'x', projectId: P2 });
    const out = svc.context({ query: 'port', projectId: P1 });
    expect(out.ids).toEqual([a.id]);
    expect(out.text).toContain('Port already in use');
    expect(out.text).toContain('Kill the old dev server with lsof');
    expect(out.text).toContain('server.ts (src/server.ts)');
    expect(out.text).not.toContain('m1');
    expect(svc.context({ query: 'nothing here', projectId: P1 })).toEqual({ text: '', ids: [] });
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
    for (const f of [() => svc.search({}), () => add(), () => svc.check({ title: 't', symptom: 's', fix: 'f' }), () => svc.context({}), () => svc.setStatus({ id: a.id, status: 'false' })]) expect(f).toThrow(expect.objectContaining({ code: RpcErrorCode.Conflict }));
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
