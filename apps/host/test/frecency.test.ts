import { FRECENCY, frecencyNow, frecencyUrlKey } from '@idx/protocol/config-frecency';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { migrations } from '../src/db/database.js';
import { FrecencyService } from '../src/frecency/frecency-service.js';

/** IDX-539: frecency on a real in-memory database with the real migrations. */
const DAY = 86_400_000;
function make(opts: { state?: 'off' | 'on' | 'limited'; projects?: string[] } = {}) {
  const db = new Database(':memory:');
  for (const m of migrations) db.exec(m);
  const clock = { t: 1_000_000_000_000 };
  const state = { v: opts.state ?? 'on' };
  const svc = new FrecencyService({
    db: db as never, now: () => clock.t, log: () => undefined,
    on: () => state.v !== 'off',
    allows: (pid) => state.v === 'on' || (state.v === 'limited' && pid !== null && (opts.projects ?? []).includes(pid)),
  });
  return { db, svc, clock, state };
}

describe('frecency (IDX-539)', () => {
  it('migration v43 adds the frecency table', () => {
    const { db } = make();
    expect(migrations.length).toBeGreaterThanOrEqual(43); // this test's own migration exists; the total and the order are held by the fingerprint fixture and db.test.ts
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'frecency'").all()).toHaveLength(1);
  });

  it('a score gains 1 per open and halves after the half-life', () => {
    const { svc, clock } = make();
    svc.record('project', 'p1');
    clock.t += FRECENCY.minGapMs + 1;
    svc.record('project', 'p1');
    expect(svc.scores('project').scores[0]!.score).toBeCloseTo(2, 3);
    clock.t += FRECENCY.halfLifeDays * DAY;
    expect(svc.scores('project').scores[0]!.score).toBeCloseTo(1, 2);
    expect(frecencyNow(4, 0, 2 * FRECENCY.halfLifeDays * DAY)).toBeCloseTo(1, 6);
  });

  it('frequent beats merely recent, recent beats long ago; best first', () => {
    const { svc, clock } = make();
    for (let i = 0; i < 6; i++) { svc.record('chat', 'often'); clock.t += DAY; }
    svc.record('chat', 'once-now');
    clock.t += 60 * DAY;
    svc.record('chat', 'once-later');
    expect(svc.scores('chat').scores.map((s) => s.key)).toEqual(['once-later', 'often', 'once-now']);
  });

  it('two opens inside the gap count once', () => {
    const { svc, clock } = make();
    svc.record('file', '/a/b.ts'); clock.t += 10; svc.record('file', '/a/b.ts');
    expect(svc.scores('file').scores[0]!.score).toBeCloseTo(1, 6);
  });

  it('Off writes nothing and answers nothing, and keeps what was saved; Forget is the only deletion', () => {
    const { svc, state } = make();
    svc.record('project', 'p1');
    state.v = 'off';
    svc.record('project', 'p2');
    expect(svc.scores('project')).toEqual({ scores: [], total: 0 });
    expect(svc.count()).toBe(1);
    state.v = 'on';
    expect(svc.scores('project').scores.map((s) => s.key)).toEqual(['p1']);
    expect(svc.forget()).toBe(1);
    expect(svc.count()).toBe(0);
  });

  it('Limited remembers only opens inside the chosen projects', () => {
    const { svc } = make({ state: 'limited', projects: ['p1'] });
    svc.record('project', 'p1'); svc.record('project', 'p2');
    svc.record('chat', 'c1', 'p1'); svc.record('chat', 'c2', 'p2'); svc.record('chat', 'c3');
    expect(svc.scores('project').scores.map((s) => s.key)).toEqual(['p1']);
    expect(svc.scores('chat').scores.map((s) => s.key)).toEqual(['c1']);
  });

  it('a page is remembered without its query or fragment; other schemes are not remembered', () => {
    expect(frecencyUrlKey('https://example.com/a/b?token=secret#x')).toBe('https://example.com/a/b');
    expect(frecencyUrlKey('http://localhost:3000/')).toBe('http://localhost:3000/');
    expect(frecencyUrlKey('file:///Users/x/a.html')).toBeNull();
    expect(frecencyUrlKey('javascript:alert(1)')).toBeNull();
    expect(frecencyUrlKey('not a url')).toBeNull();
    const { svc, db } = make();
    svc.record('url', 'https://example.com/a?token=secret');
    svc.record('url', 'file:///etc/passwd');
    expect((db.prepare('SELECT key FROM frecency').all() as Array<{ key: string }>).map((r) => r.key)).toEqual(['https://example.com/a']);
  });

  it('keeps at most maxRowsPerKind per kind, dropping the lowest decayed scores', () => {
    const { svc, db, clock } = make();
    const total = FRECENCY.maxRowsPerKind + FRECENCY.pruneSlack + 5;
    for (let i = 0; i < total; i++) { svc.record('file', `/f/${i}`); clock.t += FRECENCY.minGapMs + 1; }
    const n = (db.prepare("SELECT COUNT(*) AS n FROM frecency WHERE kind = 'file'").get() as { n: number }).n;
    expect(n).toBeLessThanOrEqual(FRECENCY.maxRowsPerKind + FRECENCY.pruneSlack);
    expect(n).toBeGreaterThanOrEqual(FRECENCY.maxRowsPerKind);
    // the oldest (lowest decayed) went first
    expect(db.prepare("SELECT 1 FROM frecency WHERE key = '/f/0'").all()).toHaveLength(0);
    expect(db.prepare(`SELECT 1 FROM frecency WHERE key = '/f/${total - 1}'`).all()).toHaveLength(1);
  });
});
