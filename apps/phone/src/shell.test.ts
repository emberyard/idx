import { describe, expect, it } from 'vitest';
import { SHELL_KEY, shellRespond, shellRoute, type ShellCache, type ShellDeps, type ShellRequest } from './sw-logic';

/** IDX-1694: a Home Screen launch is blank when the Mac does not answer; the kept page starts it instead. */
const ORIGIN = 'https://mac.tail1.ts.net';
const page: ShellRequest = { url: `${ORIGIN}/`, method: 'GET', mode: 'navigate' };
const html = (status: number, body: string) => new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
const js = (body: string) => new Response(body, { status: 200, headers: { 'content-type': 'text/javascript' } });
const memory = (): ShellCache & { map: Map<string, Response> } => {
  const map = new Map<string, Response>();
  return { map, match: async (k) => map.get(k)?.clone(), put: async (k, r) => { map.set(k, r); } };
};
const deps = (cache: ShellCache, fetcher: ShellDeps['fetch'], later: ShellDeps['later'] = () => new Promise(() => undefined)): ShellDeps => ({ fetch: fetcher, cache, later });

describe('IDX-1694 shellRoute', () => {
  it('handles only GET navigations to the start page and built files of this Mac', () => {
    expect(shellRoute(page, ORIGIN)).toBe('page');
    expect(shellRoute({ ...page, url: `${ORIGIN}/?title=x` }, ORIGIN)).toBe('page');
    expect(shellRoute({ url: `${ORIGIN}/assets/index-1.js`, method: 'GET', mode: 'cors' }, ORIGIN)).toBe('asset');
    for (const r of [
      { ...page, method: 'HEAD' }, { ...page, mode: 'cors' }, { ...page, url: `${ORIGIN}/pair` }, { ...page, url: `${ORIGIN}/ws` },
      { ...page, url: `${ORIGIN}/api/pair`, method: 'POST' }, { ...page, url: 'https://evil.example/' }, { ...page, url: `${ORIGIN}/manifest.webmanifest`, mode: 'cors' },
    ]) expect(shellRoute(r, ORIGIN), JSON.stringify(r)).toBeNull();
  });
});

describe('IDX-1694 shellRespond', () => {
  it('keeps a 200 page, and serves the kept page when the Mac does not answer in time', async () => {
    const cache = memory();
    const first = await shellRespond('page', page, deps(cache, async () => html(200, '<app>')));
    expect(await first.text()).toBe('<app>');
    await Promise.resolve();
    expect(cache.map.has(SHELL_KEY)).toBe(true);
    const slow = await shellRespond('page', page, deps(cache, () => new Promise(() => undefined), async () => 'later'));
    expect(await slow.text()).toBe('<app>');
  });

  it('serves the kept page when the Mac cannot be reached at all, and fails honestly when nothing is kept', async () => {
    const cache = memory();
    await cache.put(SHELL_KEY, html(200, '<kept>'));
    const down = await shellRespond('page', page, deps(cache, async () => { throw new TypeError('network'); }));
    expect(await down.text()).toBe('<kept>');
    await expect(shellRespond('page', page, deps(memory(), async () => { throw new TypeError('network'); }))).rejects.toThrow('network');
  });

  it('a fast answer wins over the kept page, and a 401 pairing page is shown but never kept', async () => {
    const cache = memory();
    await cache.put(SHELL_KEY, html(200, '<old>'));
    const fresh = await shellRespond('page', page, deps(cache, async () => html(200, '<new>')));
    expect(await fresh.text()).toBe('<new>');
    const removed = await shellRespond('page', page, deps(cache, async () => html(401, '<pair>')));
    expect(removed.status).toBe(401);
    expect(await (await cache.match(SHELL_KEY))!.text()).toBe('<new>');
  });

  it('built files come from the kept copy first and only a 200 non-page is kept', async () => {
    const cache = memory();
    const req: ShellRequest = { url: `${ORIGIN}/assets/a.js`, method: 'GET', mode: 'cors' };
    let calls = 0;
    const net = async () => { calls += 1; return js('code'); };
    await shellRespond('asset', req, deps(cache, net));
    await Promise.resolve();
    expect(await (await shellRespond('asset', req, deps(cache, net))).text()).toBe('code');
    expect(calls).toBe(1);
    const bad: ShellRequest = { url: `${ORIGIN}/assets/b.js`, method: 'GET', mode: 'cors' };
    await shellRespond('asset', bad, deps(cache, async () => html(401, '<pair>')));
    expect(cache.map.has(bad.url)).toBe(false);
  });
});
