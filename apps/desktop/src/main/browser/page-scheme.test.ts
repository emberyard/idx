import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { PageApprovals, PageRoots, RedirectGuard, embedKindsOf, gateRequest, isEmbedAllowed, isLocalInitiator, isRefusedRedirect, isRewritable, isServable, isSystemPath, isWideFolder, topTreeOf, pageFilePath, planPageResponse, rewriteFileUrls, routerUrlOf, toPageUrl, toShownUrl, type AllowContext, type PageRoot } from './page-scheme';

// IDX-1333 (security review finding 3): the path check behind idx-page://, on a real folder so symlinks are the OS's own.
const T = realpathSync(mkdtempSync(join(tmpdir(), 'idx-page-scheme-')));
afterAll(() => { rmSync(T, { recursive: true, force: true }); });
const w = (rel: string, body = 'x'): string => { const p = join(T, rel); mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, body); return p; };
const REPORT = join(T, 'reports/bench');
w('reports/bench/index.html', '<h1>hi</h1>');
w('reports/bench/style.css');
w('reports/bench/js/app.js');
w('reports/bench/.env', 'TOKEN=1');
w('reports/outside/secret.txt', 'secret');
symlinkSync(join(T, 'reports/outside/secret.txt'), join(REPORT, 'linked.txt'));
symlinkSync(join(T, 'reports/outside'), join(REPORT, 'linked-dir'));

let n = 0;
const newRoots = () => new PageRoots(() => (n++).toString(16).padStart(32, 'a'));
const rootOf = (folder: string): PageRoot => ({ shown: folder, real: realpathSync(folder), deep: true });
const fs = { realpath: (p: string) => realpath(p), stat: async (p: string) => { try { return { isFile: (await stat(p)).isFile() }; } catch { return null; } } };

function setup() {
  const roots = newRoots();
  const page = toPageUrl(pathToFileURL(join(REPORT, 'index.html')).href, roots, rootOf)!;
  const base = page.slice(0, page.lastIndexOf('/') + 1);
  const ask = (rel: string, method = 'GET') => planPageResponse({ method, url: new URL(rel, base).href, roots, ...fs });
  return { roots, page, base, ask };
}

describe('IDX-1333 idx-page:// serves only the page\'s own folder tree', () => {
  it('maps a local page to the scheme and back to its file:// address (the address bar keeps the path)', () => {
    const { roots, page } = setup();
    // IDX-1357: the path is the file's absolute path, so relative addresses that climb out of the folder still name the right file.
    expect(page).toBe(`idx-page://${new URL(page).host}${pathToFileURL(join(REPORT, 'index.html')).pathname}`);
    expect(new URL(page).host).toMatch(/^[a-f0-9]{32}$/);
    expect(toShownUrl(page, roots)).toBe(pathToFileURL(join(REPORT, 'index.html')).href);
    expect(toShownUrl(`${page.replace('index.html', 'js/app.js')}?q=1#h`, roots)).toBe(`${pathToFileURL(join(REPORT, 'js/app.js')).href}?q=1#h`);
    expect(toShownUrl('https://example.com/', roots)).toBe('https://example.com/');
  });

  it('only page types go through the scheme; images, PDF and text stay plain file:// views', () => {
    expect(pageFilePath('file:///a/b/report.HTML')).toBe('/a/b/report.HTML');
    expect(pageFilePath('file:///a/b/pic.svg')).toBe('/a/b/pic.svg');
    expect(pageFilePath('file:///a/b/doc.pdf')).toBeNull();
    expect(pageFilePath('https://x.dev/a.html')).toBeNull();
  });

  it('one token per folder: pages in two folders are two origins', () => {
    const roots = newRoots();
    const a = toPageUrl('file:///x/one/a.html', roots, (f) => ({ shown: f, real: f, deep: true }))!;
    const b = toPageUrl('file:///x/two/b.html', roots, (f) => ({ shown: f, real: f, deep: true }))!;
    const a2 = toPageUrl('file:///x/one/c.html', roots, (f) => ({ shown: f, real: f, deep: true }))!;
    expect(new URL(a).host).not.toBe(new URL(b).host);
    expect(new URL(a).host).toBe(new URL(a2).host);
  });

  it('serves the page, its css and its scripts with the right type, nosniff and the no-send CSP', async () => {
    const { ask } = setup();
    const html = await ask('index.html');
    expect(html.status).toBe(200);
    expect(html.path).toBe(join(REPORT, 'index.html'));
    expect(html.headers).toMatchObject({ 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
    expect(html.headers['Content-Security-Policy']).toContain("connect-src 'self'");
    expect((await ask('style.css')).headers['Content-Type']).toBe('text/css; charset=utf-8');
    expect((await ask('js/app.js')).headers['Content-Type']).toBe('text/javascript; charset=utf-8');
  });

  it('a file outside the folder is never served in place: ../ names it, the token refuses it; encoded dots are refused outright', async () => {
    const { ask } = setup();
    const r = await ask('../outside/secret.txt');
    expect(r.path).toBeUndefined();
    expect(r.status).toBe(403);
    expect((await ask('%2e%2e/outside/secret.txt')).path).toBeUndefined();
    expect((await ask('..%2Foutside%2Fsecret.txt')).path).toBeUndefined();
  });

  it('a symlink that leads out of the folder is refused (file and folder)', async () => {
    const { ask } = setup();
    expect(await ask('linked.txt')).toMatchObject({ status: 403 });
    expect(await ask('linked-dir/secret.txt')).toMatchObject({ status: 403 });
  });

  it('dot files inside the folder (.env, .git) are not served', async () => {
    const { ask } = setup();
    expect((await ask('.env')).path).toBeUndefined();
    expect(isServable(join(REPORT, '.git/config'), rootOf(REPORT))).toBe(false);
  });

  it('GET and HEAD only; an unknown token, a folder and a missing file give nothing', async () => {
    const { ask, base } = setup();
    expect(await ask('index.html', 'POST')).toMatchObject({ status: 405 });
    expect((await ask('index.html', 'HEAD')).status).toBe(200);
    expect((await ask('js')).path).toBeUndefined();
    expect((await ask('nope.html')).status).toBe(404);
    const roots = newRoots();
    expect(await planPageResponse({ method: 'GET', url: `${base}index.html`, roots, ...fs })).toMatchObject({ status: 404 });
    expect(await planPageResponse({ method: 'GET', url: 'file:///etc/hosts', roots, ...fs })).toMatchObject({ status: 403 });
  });

  it('a page right in the home folder (or above it) gets its direct neighbours only, never a tree like ~/.ssh or ~/Library', () => {
    expect(isWideFolder('/Users/sam', '/Users/sam')).toBe(true);
    expect(isWideFolder('/Users', '/Users/sam')).toBe(true);
    expect(isWideFolder('/', '/Users/sam')).toBe(true);
    expect(isWideFolder('/Users/sam/reports', '/Users/sam')).toBe(false);
    const shallow: PageRoot = { shown: '/Users/sam', real: '/Users/sam', deep: false };
    expect(isServable('/Users/sam/report.css', shallow)).toBe(true);
    expect(isServable('/Users/sam/Library/Application Support/IDX/host.json', shallow)).toBe(false);
    expect(isServable('/Users/sam/.ssh/id_ed25519', shallow)).toBe(false);
  });
});

// IDX-1342: a page's CSP still lets it put what it reads into a web image or script address, so keys and credential stores are never served.
describe('IDX-1342 idx-page:// never serves keys or credential stores, even from the page\'s own folder', () => {
  const KEY = '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----\n';
  w('reports/bench/id_ed25519', KEY);
  w('reports/bench/id_ed25519.pub', 'ssh-ed25519 AAAA me@mac');
  w('reports/bench/server.pem', '-----BEGIN CERTIFICATE-----');
  w('reports/bench/notes.txt', `my key\n${KEY}`);
  w('reports/bench/host.json', '{"token":"abc"}');
  w('reports/bench/credentials', '[default]\naws_secret_access_key=x');
  w('reports/bench/data.json', '{"rows":[1,2,3]}');
  w('reports/bench/README', 'plain');
  const head = async (p: string): Promise<string> => (await import('node:fs/promises')).readFile(p, 'latin1').then((s) => s.slice(0, 512));

  it('refuses private keys, key files, credential files and IDX\'s token file by name, and a private key under any name by its first line', async () => {
    const { roots, base } = setup();
    const ask = (rel: string) => planPageResponse({ method: 'GET', url: new URL(rel, base).href, roots, ...fs, head });
    for (const rel of ['id_ed25519', 'server.pem', 'notes.txt', 'host.json', 'credentials']) {
      const r = await ask(rel);
      expect(r.path, rel).toBeUndefined();
      expect(r.status, rel).toBe(404);
    }
  });

  it('still serves the page\'s ordinary files: data, a public key, a file with no extension', async () => {
    const { roots, base } = setup();
    const ask = (rel: string) => planPageResponse({ method: 'GET', url: new URL(rel, base).href, roots, ...fs, head });
    for (const rel of ['data.json', 'id_ed25519.pub', 'README', 'style.css', 'js/app.js', 'index.html']) {
      const r = await ask(rel);
      expect(r.status, rel).toBe(200);
      expect(r.path, rel).toBeDefined();
    }
  });
});

// IDX-1357: a local report embeds pages, images and stylesheets from OTHER folders (the owner's design explorer frames
// file:///…/builds/<x>/index.html). Each goes, by a real redirect, to its own folder's origin; nothing that could be read back does.
describe('IDX-1357 frames, images, video and stylesheets from other folders go to their own folder origin', () => {
  const SITES = join(T, 'sites');
  w('sites/alpha/index.html', '<h1>alpha</h1>');
  w('sites/alpha/own.css');
  w('sites/gamma/index.html', '<h1>gamma</h1>');
  w('sites/beta/page.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
  w('media/pic.png', 'png');
  w('media/clip.mp4', 'mp4');
  w('media/theme.css', '.x{}');
  w('media/font.woff2', 'woff');
  w('notes/secret.txt', 'TXT-SECRET');
  w('notes/data.json', '{"k":1}');
  w('notes/app.js', 'window.x = 1');
  w('notes/readme.md', '# md');
  w('notes/rows.csv', 'a,b');
  w('notes/doc.pdf', '%PDF');
  w('notes/mod.wasm', 'wasm');
  w('notes/app.js.map', '{}');
  w('notes/.env', 'ENV=1');
  w('notes/id_ed25519', '-----BEGIN OPENSSH PRIVATE KEY-----\nx\n-----END OPENSSH PRIVATE KEY-----');
  w('notes/disguised.html', '-----BEGIN RSA PRIVATE KEY-----\nx\n-----END RSA PRIVATE KEY-----');
  w('notes/host.json', '{"token":"t"}');
  w('notes/server.pem', 'pem');
  w('notes/credentials', '[default]');
  w('notes/idx.db', 'db');
  w('home/.ssh/config', 'Host x');
  w('home/top.html', '<h1>top</h1>');
  w('home/sub/pic.png', 'png');
  symlinkSync(join(T, 'notes/secret.txt'), join(T, 'sites/alpha/linked.html'));
  const head = async (p: string): Promise<string> => (await import('node:fs/promises')).readFile(p, 'latin1').then((x) => x.slice(0, 512));
  const routerUrl = (abs: string): string => routerUrlOf(abs);
  // IDX-1359: these cases are about kinds and folders, so the whole scratch tree is an open project (rule 3 a); the allow rule has its own tests.
  const allow: AllowContext = { homes: ['/nonexistent-home-idx-1359'], projects: () => [T], opened: () => [] };

  function env(rootFor: (f: string) => PageRoot = rootOf, pagePath = join(REPORT, 'index.html')) {
    const roots = newRoots();
    const page = toPageUrl(pathToFileURL(pagePath).href, roots, rootFor)!;
    const tok = new URL(page).host;
    const at = (rel: string): string => new URL(rel, page).href;
    /** What the session gate says for a request the report makes. */
    const gate = (url: string, resourceType: string, initiator: string | undefined = `idx-page://${tok}`, nearest?: string | null) =>
      gateRequest({ url, resourceType, initiator, nearestOrigin: nearest, roots, rootOf: rootFor, allow, ...fs, head });
    /** What the scheme answers (origin: the request's Origin header, sent by CORS requests only). */
    const serve = (url: string, origin?: string | null) => planPageResponse({ method: 'GET', url, origin, roots, rootOf: rootFor, ...fs, head });
    /** The whole path a request takes: the gate, then redirects (each answered by the scheme) until a file or a refusal. */
    const load = async (url: string, resourceType: string, origin?: string | null) => {
      if ('cancel' in (await gate(url, resourceType))) return { cancelled: true as const, url };
      let r = await serve(url, origin);
      let hops = 0;
      while (r.status === 307 && hops++ < 3) {
        url = r.headers.Location!;
        if ('cancel' in (await gate(url, resourceType))) return { cancelled: true as const, url };
        r = await serve(url, origin === undefined ? undefined : 'null'); // Chromium sends Origin: null after a cross-origin redirect
      }
      return { ...r, url };
    };
    return { roots, page, tok, at, gate, serve, load };
  }

  it('a frame by a climbing relative path is redirected to its own folder origin, served there, and shows its file:// address', async () => {
    const { roots, tok, at, load } = env();
    const r = await load(at('../../sites/alpha/index.html'), 'subFrame');
    expect(r).toMatchObject({ status: 200, path: join(SITES, 'alpha/index.html') });
    const to = new URL(r.url);
    expect(to.host).toMatch(/^[a-f0-9]{32}$/);
    expect(to.host).not.toBe(tok);
    expect(to.pathname).toBe(pathToFileURL(join(SITES, 'alpha/index.html')).pathname);
    expect(toShownUrl(r.url, roots)).toBe(pathToFileURL(join(SITES, 'alpha/index.html')).href);
  });

  it('a rewritten file:// address (router host) is redirected the same way: a frame, a main-frame link, a nested frame', async () => {
    const { tok, load, gate, serve } = env();
    const alpha = await load(routerUrl(join(SITES, 'alpha/index.html')), 'subFrame');
    const alphaTok = new URL(alpha.url).host;
    expect(alpha).toMatchObject({ status: 200 });
    expect(alphaTok).not.toBe(tok);
    expect((await load(routerUrl(join(SITES, 'alpha/index.html')), 'mainFrame')).url).toBe(alpha.url);
    // nested: alpha (its own origin) frames gamma from a third folder
    const g = routerUrl(join(SITES, 'gamma/index.html'));
    expect(await gate(g, 'subFrame', `idx-page://${alphaTok}`)).toEqual({});
    const gamma = await serve(g);
    expect(gamma.status).toBe(307);
    expect(new Set([tok, alphaTok, new URL(gamma.headers.Location!).host]).size).toBe(3);
  });

  it('two pages of one folder share its origin; a file in the page\'s own folder is served in place', async () => {
    const { load, at, tok } = env();
    const a = await load(routerUrl(join(SITES, 'alpha/index.html')), 'subFrame');
    const b = await load(routerUrl(join(SITES, 'alpha/own.css')), 'stylesheet');
    expect(new URL(a.url).host).toBe(new URL(b.url).host);
    for (const [rel, kind] of [['style.css', 'stylesheet'], ['index.html', 'subFrame'], ['data.json', 'xhr']] as const) {
      const r = await load(at(rel), kind);
      expect(r, rel).toMatchObject({ status: 200 });
      expect(new URL(r.url).host, rel).toBe(tok);
    }
  });

  it('images (also svg), video and stylesheets from another folder load with CORP cross-origin and no CORS grant', async () => {
    const { at, load } = env();
    for (const [rel, kind] of [['../../media/pic.png', 'image'], ['../../sites/beta/page.svg', 'image'], ['../../media/clip.mp4', 'media'], ['../../media/theme.css', 'stylesheet']] as const) {
      const r = await load(at(rel), kind);
      expect(r, rel).toMatchObject({ status: 200 });
      if (!('headers' in r)) throw new Error(rel);
      expect(r.headers['Cross-Origin-Resource-Policy'], rel).toBe('cross-origin');
      expect(Object.keys(r.headers).some((h) => /^access-control-/i.test(h)), rel).toBe(false);
    }
    const frame = await load(at('../../sites/alpha/index.html'), 'subFrame');
    expect('headers' in frame && frame.headers['Cross-Origin-Resource-Policy']).toBe('same-origin');
  });

  it('a CORS request (crossorigin image, fetch) for another folder\'s file is refused: at the router, and after the redirect (Origin: null)', async () => {
    const { tok, at, load, serve } = env();
    const report = `idx-page://${tok}`;
    expect(await load(routerUrl(join(T, 'media/pic.png')), 'image', report)).toMatchObject({ status: 403 });
    expect(await load(at('../../media/pic.png'), 'image', report)).toMatchObject({ status: 403 });
    const target = (await serve(at('../../media/pic.png'))).headers.Location!;
    for (const origin of [report, 'null', 'https://evil.dev']) expect((await serve(target, origin)).status, origin).toBe(403);
    expect((await serve(target, `idx-page://${new URL(target).host}`)).status).toBe(200); // its own origin (a page of that folder)
    expect((await serve(at('style.css'), report)).status).toBe(200); // the report's own files still answer its CORS requests
  });

  it('only the kind that can show a type passes the gate: a page as a frame, an image as an image; never a script, a fetch, a font', async () => {
    const { at, gate } = env();
    const refused = async (rel: string, kind: string) =>
      'cancel' in (await gate(at(rel), kind)) && 'cancel' in (await gate(routerUrl(join(REPORT, rel)), kind));
    for (const [rel, kind] of [
      ['../../media/pic.png', 'subFrame'], ['../../sites/alpha/index.html', 'image'], ['../../sites/alpha/index.html', 'xhr'],
      ['../../media/pic.png', 'xhr'], ['../../notes/app.js', 'script'], ['../../media/font.woff2', 'font'], ['../../media/theme.css', 'xhr'],
      ['../../sites/alpha/index.html', 'other'], ['../../media/clip.mp4', 'image'],
    ] as const) expect(await refused(rel, kind), `${rel} as ${kind}`).toBe(true);
  });

  // For each file type, through every kind of request, what happens: never redirected, never served, from another folder.
  const TYPES: Array<[string, string]> = [
    ['notes/secret.txt', '.txt'], ['notes/data.json', '.json'], ['notes/app.js', '.js (script)'], ['notes/readme.md', '.md'], ['notes/rows.csv', '.csv'],
    ['notes/doc.pdf', '.pdf'], ['notes/mod.wasm', '.wasm'], ['notes/app.js.map', '.map'], ['media/font.woff2', 'font'],
    ['notes/.env', 'dot file'], ['home/.ssh/config', '~/.ssh/config'], ['notes/id_ed25519', 'private key by name'], ['notes/disguised.html', 'private key in a .html'],
    ['notes/host.json', 'IDX token file'], ['notes/server.pem', '.pem'], ['notes/credentials', 'credentials'], ['notes/idx.db', 'IDX database'],
  ];
  const KINDS = ['mainFrame', 'subFrame', 'image', 'media', 'stylesheet', 'script', 'xhr', 'font', 'other'];
  it.each(TYPES)('%s (%s) in another folder is never redirected or served, whatever the request kind or address', async (rel) => {
    const { tok, load, serve } = env();
    const viaToken = `idx-page://${tok}${pathToFileURL(join(T, rel)).pathname}`; // a climbing or root-relative address on the report's token
    for (const url of [routerUrl(join(T, rel)), viaToken]) {
      for (const kind of KINDS) {
        const r = await load(url, kind);
        expect('path' in r && r.path, `${rel} ${kind} ${url}`).toBeFalsy();
      }
      const direct = await serve(url); // even past the gate (no webRequest): never a file, never a redirect
      expect(direct.path, `${rel} direct`).toBeUndefined();
      expect(direct.status, `${rel} direct`).not.toBe(307);
    }
  });

  it('a symlink in another folder that leads out of it is refused', async () => {
    const { load } = env();
    expect(await load(routerUrl(join(SITES, 'alpha/linked.html')), 'subFrame')).not.toHaveProperty('path');
  });

  it('a wide folder (home) still serves only its direct children in place; a deeper image goes to its own folder, a deeper read is refused', async () => {
    const wide = (f: string): PageRoot => ({ shown: f, real: realpathSync(f), deep: f !== join(T, 'home') });
    const { tok, at, load } = env(wide, join(T, 'home/top.html'));
    expect(new URL((await load(at('top.html'), 'subFrame')).url).host).toBe(tok);
    const img = await load(at('sub/pic.png'), 'image');
    expect(img).toMatchObject({ status: 200 });
    expect(new URL(img.url).host).not.toBe(tok);
    expect(await load(at('sub/pic.png'), 'xhr')).toMatchObject({ cancelled: true });
    expect(await load(at('sub/pic.png'), 'image', `idx-page://${tok}`)).toMatchObject({ status: 403 });
    for (const kind of KINDS) expect(await load(at('.ssh/config'), kind), kind).not.toHaveProperty('path');
  });
});

// A web page never frames or loads anything local, by file:// (Chromium refuses it) or by an idx-page:// address it learned.
describe('IDX-1357 web pages never reach the scheme', () => {
  it('only IDX itself (no initiator) and local pages may ask; http, https and opaque web frames are cancelled', async () => {
    expect(isLocalInitiator(undefined)).toBe(true);
    expect(isLocalInitiator('idx-page://0123456789abcdef0123456789abcdef')).toBe(true);
    expect(isLocalInitiator('https://evil.dev')).toBe(false);
    expect(isLocalInitiator('http://127.0.0.1:8080')).toBe(false);
    expect(isLocalInitiator('null', 'https://evil.dev')).toBe(false);
    expect(isLocalInitiator('null', null)).toBe(false);
    expect(isLocalInitiator('null', 'idx-page://0123456789abcdef0123456789abcdef')).toBe(true);
    expect(isLocalInitiator('idx-pagex://a')).toBe(false);
    const roots = newRoots();
    const page = toPageUrl(pathToFileURL(join(REPORT, 'index.html')).href, roots, rootOf)!;
    for (const kind of ['mainFrame', 'subFrame', 'image', 'stylesheet', 'xhr']) {
      for (const url of [page, routerUrlOf(join(T, 'media/pic.png'))]) {
        expect(await gateRequest({ url, resourceType: kind, initiator: 'https://evil.dev', roots, ...fs }), `${kind} ${url}`).toEqual({ cancel: true });
      }
    }
    expect(await gateRequest({ url: 'https://example.com/a.png', resourceType: 'image', initiator: 'https://evil.dev', roots, ...fs })).toEqual({});
  });
});

describe('IDX-1357 the file:// rewrite and the router host', () => {
  it('IDX-1359: maps file:///x and file://localhost/x (any case) in address attributes only', () => {
    expect(rewriteFileUrls('<iframe src="file:///Users/sam/x.html"></iframe><img SRC=FILE:///y.png><a href=\'file://localhost/z.html\'>')).toBe('<iframe src="idx-page://file/Users/sam/x.html"></iframe><img SRC=idx-page://file/y.png><a href=\'idx-page://file/z.html\'>');
    expect(rewriteFileUrls("location.protocol === 'file:' || u.startsWith('file://')")).toBe("location.protocol === 'file:' || u.startsWith('file://')");
  });
  it('rewrites pages, svg and css only (IDX-1359: never scripts or json)', () => {
    for (const t of ['text/html; charset=utf-8', 'application/xhtml+xml', 'image/svg+xml', 'text/css; charset=utf-8']) expect(isRewritable(t), t).toBe(true);
    for (const t of ['image/png', 'text/plain; charset=utf-8', 'application/octet-stream', 'video/mp4', 'font/woff2', 'text/javascript; charset=utf-8', 'application/json']) expect(isRewritable(t), t).toBe(false);
  });
  it('the router host never serves a file itself (only redirects), and keeps its internal address', async () => {
    const roots = newRoots();
    const u = routerUrlOf(join(REPORT, 'index.html'));
    const r = await planPageResponse({ method: 'GET', url: u, roots, rootOf, ...fs });
    expect(r.status).toBe(307);
    expect(r.path).toBeUndefined();
    expect((await planPageResponse({ method: 'GET', url: u, roots, ...fs })).status).toBe(403); // no folder records: no redirect
    expect(toShownUrl(`${u}?q=1#h`, roots)).toBe(`${u}?q=1#h`); // IDX-1359: the router is never a page's own address, so it is shown as it is
    expect(toShownUrl('idx-page://file/a/.ssh/x', roots)).toBe('idx-page://file/a/.ssh/x'); // a dot path is never shown as a file
  });
  it('embed kinds by type', () => {
    expect(embedKindsOf('/a/x.html')).toEqual(['page']);
    expect(embedKindsOf('/a/x.svg')).toEqual(['page', 'image']);
    expect(embedKindsOf('/a/x.mp3')).toEqual(['media']);
    expect(embedKindsOf('/a/x.css')).toEqual(['css']);
    for (const f of ['/a/x.js', '/a/x.json', '/a/x.txt', '/a/x.woff2', '/a/x', '/a/.env']) expect(embedKindsOf(f), f).toEqual([]);
  });
});

// IDX-1359: the independent review of #1314. Each proof the reviewer ran is a case here (and in scripts/live/local-page-scope-check.mjs).
describe('IDX-1359 review fixes', () => {
  const H = join(T, 'h1359'); // a scratch home
  const homes = [H];
  const f = (rel: string, body = 'x'): string => w(join('h1359', rel), body);
  const LAB = 'Library/Caches/rahul-reset';
  f(`${LAB}/idx-llm-lab/research/report.html`, '<h1>report</h1>');
  f(`${LAB}/outreach/research/builds/v1.html`, '<h1>build</h1>');
  f(`${LAB}/outreach/research/builds/shot.png`, 'png');
  f('projects/acme/index.html', '<h1>acme</h1>');
  f('projects/acme/config.js', 'window.ACME_CONFIG = {}');
  f('projects/acme/theme.css', ':root{}');
  f('projects/acme/logo.png', 'png');
  f('Downloads/report/index.html', '<h1>evil</h1>');
  f('Downloads/report/disguised.png', '-----BEGIN RSA PRIVATE KEY-----\nx\n-----END RSA PRIVATE KEY-----');
  f('Downloads/report/inner/pic.png', 'png');
  f('Pictures/private/passport.png', 'png');
  f('Library/App/index.html', '<h1>lib</h1>');
  f('Desktop/a/x.html', '<h1>a</h1>');
  f('Desktop/b/y.png', 'png');
  const rootFor = (folder: string): PageRoot => ({ shown: folder, real: realpathSync(folder), deep: !isWideFolder(realpathSync(folder), H) });
  const ctx = (projects: string[] = [], opened: string[] = []): AllowContext => ({ homes, projects: () => projects, opened: () => opened });
  function at(pagePath: string, allow: AllowContext = ctx()) {
    const roots = newRoots();
    const page = toPageUrl(pathToFileURL(pagePath).href, roots, rootFor)!;
    const tok = new URL(page).host;
    const self = `idx-page://${tok}`;
    const head = async (p: string): Promise<string> => (await import('node:fs/promises')).readFile(p, 'latin1').then((x) => x.slice(0, 512));
    const approved: string[] = [];
    /** initiator 'app': none (a load IDX itself starts). */
    const gate = (url: string, resourceType: string, initiator: string = self, nearest?: string | null) =>
      gateRequest({ url, resourceType, initiator: initiator === 'app' ? undefined : initiator, nearestOrigin: nearest, roots, rootOf: rootFor, allow, approve: (u) => approved.push(u), ...fs, head });
    const tokenOf = (abs: string): string => new URL(toPageUrl(pathToFileURL(abs).href, roots, rootFor)!).host;
    const serve = (url: string) => planPageResponse({ method: 'GET', url, roots, rootOf: rootFor, ...fs, head });
    return { roots, page, tok, self, gate, tokenOf, serve, approved };
  }
  const abs = (rel: string): string => join(H, rel);
  const viaToken = (tok: string, rel: string): string => `idx-page://${tok}${pathToFileURL(abs(rel)).pathname}`;

  it('finding 1: only the folder\'s own sender (or IDX) gets its files in place; a leaked token is worth no more than the router', async () => {
    const { gate, tokenOf, approved } = at(abs('Downloads/report/index.html'));
    const B = tokenOf(abs('projects/acme/index.html')); // the victim folder's token, as e.origin leaks it
    const js = viaToken(B, 'projects/acme/config.js');
    expect(await gate(js, 'script')).toEqual({ cancel: true }); // the reviewer's proof: <script src> with the leaked token
    expect(await gate(js, 'script', `idx-page://${B}`)).toEqual({}); // the folder's own page still runs its own script
    expect(await gate(js, 'script', 'null', `idx-page://${B}`)).toEqual({}); // and an opaque frame of its own document
    expect(await gate(js, 'script', 'app')).toEqual({}); // IDX itself
    expect(await gate(js, 'script', 'null', 'idx-page://0123456789abcdef0123456789abcdef')).toEqual({ cancel: true });
    for (const kind of ['xhr', 'font', 'other']) expect(await gate(viaToken(B, 'projects/acme/theme.css'), kind), kind).toEqual({ cancel: true });
    expect(approved.every((u) => u === js)).toBe(true);
  });

  it('finding 1: a leaked token gets only what the router gives, under the same allow rule', async () => {
    const { gate, tokenOf } = at(abs('Downloads/report/index.html'), ctx([abs('projects')]));
    const B = tokenOf(abs('projects/acme/index.html'));
    expect(await gate(viaToken(B, 'projects/acme/logo.png'), 'image')).toEqual({}); // a project open in the app: allowed (a)
    expect(await gate(routerUrlOf(abs('projects/acme/logo.png')), 'image')).toEqual({});
    const closed = at(abs('Downloads/report/index.html'));
    const B2 = closed.tokenOf(abs('projects/acme/index.html'));
    expect(await closed.gate(viaToken(B2, 'projects/acme/logo.png'), 'image')).toEqual({ cancel: true }); // project not open: refused
  });

  it('rule 3: the allow table (system paths, open projects, opened folders, one top-level tree)', () => {
    const c = ctx([abs('projects/acme')], [abs('Desktop/a')]);
    const ok = (target: string, embedder: string) => isEmbedAllowed([abs(target)], [abs(embedder)], c);
    expect(ok(`${LAB}/outreach/research/builds/v1.html`, `${LAB}/idx-llm-lab/research`)).toBe(true); // the owner's real case (c)
    expect(ok('Desktop/b/y.png', 'Desktop/zz')).toBe(true); // both under ~/Desktop (c)
    expect(ok('projects/acme/logo.png', 'Downloads/report')).toBe(true); // an open project (a)
    expect(ok('Desktop/a/x.html', 'Documents/q')).toBe(true); // a folder the owner opened a page from (b)
    expect(ok('Pictures/private/passport.png', 'Downloads/report')).toBe(false); // the reviewer's oracle proof
    expect(ok('Library/App/index.html', 'Library/App2')).toBe(false); // finding 7: ~/Library (not Caches) is never embedded
    expect(ok(`${LAB}/outreach/x.html`, 'Library/Caches/other-app')).toBe(false); // a different tree under Caches
    expect(ok('x.png', 'Downloads/report')).toBe(false); // a file directly in home belongs to no tree
    for (const p of ['/Library/x.html', '/System/x.png', '/Applications/X.app/a.html', '/private/etc/hosts', '/etc/x.css', '/usr/share/a.png', `${dirname(H)}/someone-else/a.png`]) {
      expect(isSystemPath(p, homes), p).toBe(true);
    }
    for (const p of ['/private/tmp/x.png', '/private/var/folders/ab/T/x.html', abs(`${LAB}/a.png`), abs('Desktop/a.png')]) expect(isSystemPath(p, homes), p).toBe(false);
    expect(topTreeOf(abs(`${LAB}/idx-llm-lab/research`), homes)).toBe(abs(LAB));
    expect(topTreeOf(abs('Desktop'), homes)).toBe(abs('Desktop'));
    expect(topTreeOf(H, homes)).toBeNull();
    expect(topTreeOf('/opt/x', homes)).toBeNull();
    // a project at home (wide) grants only its direct children
    expect(isEmbedAllowed([abs('Pictures/private/passport.png')], [abs('Downloads/report')], ctx([H]))).toBe(false);
  });

  it('rule 3: a refused target answers exactly like a missing one (the same cancel), for every embed kind', async () => {
    const { gate } = at(abs('Downloads/report/index.html'));
    for (const [rel, kind] of [['Pictures/private/passport.png', 'image'], ['Pictures/private/nope.png', 'image'], ['projects/acme/theme.css', 'stylesheet'], ['projects/acme/nope.css', 'stylesheet'], ['Library/App/index.html', 'subFrame'], ['Library/App/nope.html', 'subFrame']] as const) {
      expect(await gate(routerUrlOf(abs(rel)), kind), rel).toEqual({ cancel: true });
    }
    expect(await gate(routerUrlOf(abs('Downloads/report/inner/pic.png')), 'image')).toEqual({}); // its own tree still embeds
  });

  it('rule 3: the owner\'s real case passes the whole path (gate, redirect to the file\'s own folder, served there)', async () => {
    const { gate, serve } = at(abs(`${LAB}/idx-llm-lab/research/report.html`));
    const u = routerUrlOf(abs(`${LAB}/outreach/research/builds/v1.html`));
    expect(await gate(u, 'subFrame')).toEqual({});
    const r = await serve(u);
    expect(r.status).toBe(307);
    expect(await gate(r.headers.Location!, 'subFrame')).toEqual({});
    expect((await serve(r.headers.Location!)).path).toBe(abs(`${LAB}/outreach/research/builds/v1.html`));
  });

  it('a link that takes the tab to another folder is refused only at system paths', async () => {
    const { gate } = at(abs('Downloads/report/index.html'));
    expect(await gate(routerUrlOf(abs('Desktop/a/x.html')), 'mainFrame')).toEqual({});
    expect(await gate(routerUrlOf(abs('Library/App/index.html')), 'mainFrame')).toEqual({ cancel: true });
  });

  it('finding 2: a redirect into idx-page:// is refused unless it comes from idx-page:// itself', () => {
    expect(isRefusedRedirect('http://127.0.0.1:9/redir', 'idx-page://file/a/b.html')).toBe(true);
    expect(isRefusedRedirect('https://x.dev/', 'idx-page://0123456789abcdef0123456789abcdef/a.html?q#h')).toBe(true);
    expect(isRefusedRedirect(undefined, 'idx-page://file/a/b.html')).toBe(true); // unknown start: refused
    expect(isRefusedRedirect('idx-page://file/a/b.html', 'idx-page://0123456789abcdef0123456789abcdef/a/b.html')).toBe(false); // the scheme's own
    expect(isRefusedRedirect('http://a.dev/', 'https://b.dev/')).toBe(false);
    const g = new RedirectGuard();
    g.note(7, 'http://127.0.0.1:9/redir', 'idx-page://file/a/b.html');
    g.note(8, 'idx-page://file/a/b.html', 'idx-page://0123456789abcdef0123456789abcdef/a/b.html');
    expect(g.refuses(7)).toBe(true);
    expect(g.refuses(7)).toBe(false); // once
    expect(g.refuses(8)).toBe(false);
  });

  it('finding 5: pushState outside the token\'s folder is never shown as a file', () => {
    const { roots, page, tok } = at(abs('Downloads/report/index.html'));
    expect(toShownUrl(page, roots)).toBe(pathToFileURL(abs('Downloads/report/index.html')).href);
    expect(toShownUrl(`${viaToken(tok, 'Downloads/report/inner/a.html')}?q#h`, roots)).toBe(`${pathToFileURL(abs('Downloads/report/inner/a.html')).href}?q#h`);
    const spoof = viaToken(tok, 'projects/acme/invoice.html'); // the reviewer's proof
    expect(toShownUrl(spoof, roots)).toBe(spoof);
    expect(toShownUrl(viaToken(tok, 'Downloads/report2/x.html'), roots)).toBe(viaToken(tok, 'Downloads/report2/x.html')); // a prefix is not inside
  });

  it('finding 8: a private key is refused under an image name in the page\'s own folder', async () => {
    const { tok, serve } = at(abs('Downloads/report/index.html'));
    expect((await serve(viaToken(tok, 'Downloads/report/disguised.png'))).status).toBe(404);
    expect((await serve(viaToken(tok, 'Downloads/report/inner/pic.png'))).status).toBe(200);
  });

  it('the handler serves only what the gate approved, once, before it expires', () => {
    let now = 0;
    const a = new PageApprovals(1000, () => now);
    a.approve('idx-page://t/a.png#x');
    expect(a.take('idx-page://t/a.png')).toBe(true);
    expect(a.take('idx-page://t/a.png')).toBe(false);
    a.approve('idx-page://t/b.png');
    now = 2000;
    expect(a.take('idx-page://t/b.png')).toBe(false);
  });

  it('finding 4: only addresses change; visible text, script text, JSON and comments stay as written', () => {
    const html = `<code>file:///Users/sam/secret/path.txt</code><script>window.__inline = "file:///etc/passwd"; const j = {"u":"file:///x.html"};</script>
<!-- file:///c.html --><img srcset="file:///a.png 1x, file:///b.png 2x" style="background:url('file:///bg.png')"><style>.x{background:url(file:///s.png)} .y::before{content:"file:///t"}</style><textarea>file:///ta</textarea><video poster="file:///p.png"></video><svg><image xlink:href="file:///i.png"/></svg>`;
    const out = rewriteFileUrls(html);
    expect(out).toContain('<code>file:///Users/sam/secret/path.txt</code>');
    expect(out).toContain('window.__inline = "file:///etc/passwd"; const j = {"u":"file:///x.html"};');
    expect(out).toContain('<!-- file:///c.html -->');
    expect(out).toContain('srcset="idx-page://file/a.png 1x, idx-page://file/b.png 2x"');
    expect(out).toContain("style=\"background:url('idx-page://file/bg.png')\"");
    expect(out).toContain('.x{background:url(idx-page://file/s.png)} .y::before{content:"file:///t"}');
    expect(out).toContain('<textarea>file:///ta</textarea>');
    expect(out).toContain('poster="idx-page://file/p.png"');
    expect(out).toContain('xlink:href="idx-page://file/i.png"');
    expect(rewriteFileUrls('@import "file:///a.css"; .z{content:"file:///q"} .w{background:url( "file:///w.png" )}', 'text/css; charset=utf-8'))
      .toBe('@import "idx-page://file/a.css"; .z{content:"file:///q"} .w{background:url( "idx-page://file/w.png" )}');
    expect(rewriteFileUrls('<a title="file:///x" href="file:///y.html">file:///z</a>')).toBe('<a title="file:///x" href="idx-page://file/y.html">file:///z</a>');
  });
});
