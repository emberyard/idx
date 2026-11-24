import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { ANNOTATE, type AnnotationTarget } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { AnnotateAddParams } from '@idx/protocol/schemas';
import { AnnotationService } from '../src/annotations/annotation-service.js';
import { migrations } from '../src/db/database.js';

/** IDX-516: comments on Browser pages, on a real database. */
const target: AnnotationTarget = {
  kind: 'element', selector: 'main > button.buy', tag: 'button', html: '<button class="buy">Buy</button>', text: 'Buy', selection: '',
  styles: { color: 'rgb(0, 0, 0)' }, rect: { x: 10, y: 20, w: 80, h: 30 }, viewport: { w: 1000, h: 700 },
};

function service(labsOn = true) {
  const db = new Database(':memory:');
  for (const m of migrations) db.exec(m);
  let t = 1_000;
  const svc = new AnnotationService({ db, now: () => (t += 10), labs: { allows: () => labsOn } });
  return { db, svc };
}
const add = (svc: AnnotationService, url: string, note = 'n') => svc.add({ projectId: 'p1', url, title: 'T', kind: 'comment', note, target });

describe('migration v44 (IDX-516)', () => {
  it('adds page_annotations and nothing else', () => {
    const db = new Database(':memory:');
    const v44 = 43; // later migrations have their own tests
    for (let v = 0; v < v44; v++) db.exec(migrations[v]!);
    const tables = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>).map((x) => x.name);
    const before = tables();
    db.exec(migrations[v44]!);
    expect(tables().filter((x) => !before.includes(x))).toEqual(['page_annotations']);
    db.close();
  });
});

describe('AnnotationService', () => {
  it('keeps comments per page address (fragment and trailing slash do not make a new page)', () => {
    const { svc } = service();
    const a = add(svc, 'http://localhost:3000/shop/#cart', 'one');
    add(svc, 'http://localhost:3000/shop', 'two');
    add(svc, 'http://localhost:3000/other', 'three');
    expect(svc.list('p1', a.pageKey).map((x) => x.note)).toEqual(['one', 'two']);
    expect(svc.list('p1').length).toBe(3);
    expect(svc.list('p2').length).toBe(0);
    expect(a.target).toEqual(target);
    expect(a.status).toBe('open');
  });

  it('resolves, reopens and deletes', () => {
    const { svc } = service();
    const a = add(svc, 'https://example.com/a');
    const r = svc.resolve(a.id, true);
    expect(r.status).toBe('resolved');
    expect(r.resolvedAt).toBeGreaterThan(a.createdAt);
    expect(svc.resolve(a.id, false)).toMatchObject({ status: 'open', resolvedAt: null });
    svc.remove(a.id);
    expect(svc.list('p1')).toEqual([]);
    expect(() => svc.resolve(a.id, true)).toThrowError(expect.objectContaining({ code: RpcErrorCode.NotFound }));
  });

  it('refuses a page that is not web or a file, and a full page', () => {
    const { svc } = service();
    expect(() => add(svc, 'about:blank')).toThrowError(expect.objectContaining({ code: RpcErrorCode.InvalidParams }));
    expect(() => add(svc, 'javascript:alert(1)')).toThrowError(expect.objectContaining({ code: RpcErrorCode.InvalidParams }));
    for (let i = 0; i < ANNOTATE.limits.perPage; i++) add(svc, 'https://example.com/full');
    expect(() => add(svc, 'https://example.com/full')).toThrowError(expect.objectContaining({ code: RpcErrorCode.Conflict }));
    expect(() => add(svc, 'https://example.com/other')).not.toThrow();
  });

  it('adding follows the Labs switch; reading and resolving do not', () => {
    const { db } = service();
    const on = new AnnotationService({ db, now: () => 5, labs: { allows: () => true } });
    const a = add(on, 'https://example.com/a');
    const off = new AnnotationService({ db, now: () => 6, labs: { allows: () => false } });
    expect(() => add(off, 'https://example.com/a')).toThrowError(expect.objectContaining({ code: RpcErrorCode.Conflict }));
    expect(off.list('p1').length).toBe(1);
    expect(off.resolve(a.id, true).status).toBe('resolved');
  });

  it('one comment whose target is not JSON does not hide the others', () => {
    const { db, svc } = service();
    const bad = add(svc, 'https://example.com/a', 'broken');
    add(svc, 'https://example.com/a', 'kept');
    db.prepare("UPDATE page_annotations SET target = '{' WHERE id = ?").run(bad.id);
    expect(svc.list('p1').map((x) => x.note)).toEqual(['kept']);
    db.close();
  });

  it('the RPC params are strict and capped (the page is untrusted)', () => {
    const base = { projectId: 'p1', url: 'https://example.com', title: 't', kind: 'ask', note: 'x', target };
    expect(AnnotateAddParams.safeParse(base).success).toBe(true);
    expect(AnnotateAddParams.safeParse({ ...base, kind: 'delete' }).success).toBe(false);
    expect(AnnotateAddParams.safeParse({ ...base, extra: 1 }).success).toBe(false);
    expect(AnnotateAddParams.safeParse({ ...base, note: 'x'.repeat(ANNOTATE.limits.noteChars + 1) }).success).toBe(false);
    expect(AnnotateAddParams.safeParse({ ...base, target: { ...target, html: 'x'.repeat(ANNOTATE.limits.htmlChars * 2 + 1) } }).success).toBe(false);
    expect(AnnotateAddParams.safeParse({ ...base, target: { ...target, rect: { x: Infinity, y: 0, w: 1, h: 1 } } }).success).toBe(false);
  });
});
