import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { PageRoots, isServable, isWideFolder, pageFilePath, planPageResponse, toPageUrl, toShownUrl, type PageRoot } from './page-scheme';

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
    expect(page).toMatch(/^idx-page:\/\/[a-f0-9]{32}\/index\.html$/);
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

  it('a file outside the folder cannot be named: ../ is normalised inside the folder and finds nothing', async () => {
    const { ask } = setup();
    const r = await ask('../outside/secret.txt');
    expect(r.path).toBeUndefined();
    expect(r.status).toBe(404);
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
