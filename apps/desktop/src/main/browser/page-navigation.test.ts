import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { CrossFolderMarks, PageRoots, crossesFolder, gateRequest, isOwnSender, localTargetOf, planPageNavigation, toPageUrl, type PageRoot } from './page-scheme';
import { realpath, stat } from 'node:fs/promises';

// IDX-1360 (review 2 of #1316): a local page's own navigation to another folder, and the opaque own-sender (L2-4).
const T = realpathSync(mkdtempSync(join(tmpdir(), 'idx-1360-nav-')));
afterAll(() => { rmSync(T, { recursive: true, force: true }); });
const H = join(T, 'home');
const homes = [H];
const w = (rel: string, body = 'x'): string => { const p = join(H, rel); mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, body); return p; };
const ATT = w('Downloads/report/index.html');
const ECHO = w('projects/docs-repo/docs/echo.html');
w('projects/docs-repo/docs/notes.json', '{"k":"DOCS-REPO-SECRET"}');
const SIB = w('Downloads/other/page.html');
const OWN = w('Downloads/report/sub/next.html');
const LIB = w('Library/App/index.html');
const REPORT = w('Library/Caches/rahul-reset/idx-llm-lab/research/DESIGN-EXPLORER-22NOV.html');
const BUILD = w('Library/Caches/rahul-reset/outreach/dover/build/index.html');
const href = (p: string): string => pathToFileURL(p).href;
let n = 0;
const roots = new PageRoots(() => (n++).toString(16).padStart(32, 'b'));
const rootOf = (folder: string): PageRoot => ({ shown: folder, real: realpathSync(folder), deep: true });
const page = (p: string): string => toPageUrl(href(p), roots, rootOf)!;
const router = (p: string, tail = ''): string => `idx-page://file${pathToFileURL(p).pathname}${tail}`;
const PAY = '#%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E';

describe('IDX-1360 L2-1: a page cannot drive another folder\'s page without a click', () => {
  it('the reviewer\'s proof: no click, router address with a payload hash, from ~/Downloads into a repo docs folder: refused', () => {
    expect(planPageNavigation(page(ATT), router(ECHO, PAY), false, roots, homes)).toEqual({ kind: 'refuse' });
    expect(planPageNavigation(page(ATT), `${href(ECHO)}${PAY}`, false, roots, homes)).toEqual({ kind: 'refuse' });
    // a token learned through postMessage's e.origin is no different
    expect(planPageNavigation(page(ATT), `${page(ECHO).split('#')[0]}${PAY}`, false, roots, homes)).toEqual({ kind: 'refuse' });
  });
  it('clicked, into another top-level tree: it loads, but the query and hash are dropped', () => {
    expect(planPageNavigation(page(ATT), router(ECHO, `?q=1${PAY}`), true, roots, homes)).toEqual({ kind: 'load', path: ECHO, fileUrl: href(ECHO) });
  });
  it('clicked, inside the same top-level tree: query and hash dropped too (L3-2: one clickjacked click must not carry a payload)', () => {
    expect(planPageNavigation(page(ATT), router(SIB, '?q=1#h'), true, roots, homes)).toEqual({ kind: 'load', path: SIB, fileUrl: href(SIB) });
    // the owner's layout: a report under ~/Library/Caches/rahul-reset links a build in another folder of the same tree
    expect(planPageNavigation(page(REPORT), router(BUILD, '#x'), true, roots, homes)).toEqual({ kind: 'load', path: BUILD, fileUrl: href(BUILD) });
  });
  it('crossesFolder: own tree no, another folder yes, not local null (frames are judged with it)', () => {
    expect(crossesFolder(page(ATT), router(OWN, PAY), roots)).toBe(false);
    expect(crossesFolder(page(ATT), router(SIB), roots)).toBe(true);
    expect(crossesFolder(router(ATT), router(ATT), roots)).toBe(true); // the router host owns no folder
    expect(crossesFolder('https://x.test/', router(SIB), roots)).toBeNull();
    expect(crossesFolder(page(ATT), 'https://x.test/', roots)).toBeNull();
  });
  it('CrossFolderMarks: per pane, keyed without the hash, used once, expire', () => {
    let now = 0;
    const m = new CrossFolderMarks(1000, () => now);
    m.mark(1, 'idx-page://t/a.html');
    expect(m.take(2, 'idx-page://t/a.html')).toBe(false);
    expect(m.take(1, 'idx-page://t/a.html#x')).toBe(true);
    expect(m.take(1, 'idx-page://t/a.html')).toBe(false);
    m.mark(1, 'idx-page://t/b.html'); now = 1001;
    expect(m.take(1, 'idx-page://t/b.html')).toBe(false);
  });
  it('never into a system path, never to a non-page, even clicked', () => {
    expect(planPageNavigation(page(ATT), router(LIB, PAY), true, roots, homes)).toEqual({ kind: 'refuse' });
    expect(planPageNavigation(page(ATT), router(join(H, 'projects/docs-repo/docs/notes.json')), true, roots, homes)).toEqual({ kind: 'refuse' });
    expect(planPageNavigation(page(ATT), href('/etc/hosts.html'), true, roots, homes)).toEqual({ kind: 'refuse' });
  });
  it('links inside the page\'s own folder tree are unchanged (hash and all, clicked or not)', () => {
    expect(planPageNavigation(page(ATT), `idx-page://${new URL(page(ATT)).host}${pathToFileURL(OWN).pathname}${PAY}`, false, roots, homes)).toEqual({ kind: 'same' });
    expect(planPageNavigation(page(ATT), router(OWN, PAY), false, roots, homes)).toEqual({ kind: 'same' });
  });
  it('only local pages and local targets are planned here (web pages and web addresses keep the view\'s other rules)', () => {
    expect(planPageNavigation('https://example.com/', router(ECHO), false, roots, homes)).toBeNull();
    expect(planPageNavigation(page(ATT), 'https://example.com/#x', false, roots, homes)).toBeNull();
    expect(planPageNavigation(page(ATT), 'about:blank', false, roots, homes)).toBeNull();
  });
  it('an error page on the router host owns no folder: every target from it is another folder', () => {
    expect(planPageNavigation(router(ATT), router(ATT, PAY), false, roots, homes)).toEqual({ kind: 'refuse' });
  });
  it('reads the path, query and hash of both local address forms', () => {
    expect(localTargetOf(router(ECHO, '?a=1#b'))).toEqual({ path: ECHO, search: '?a=1', hash: '#b' });
    expect(localTargetOf(`${href(ECHO)}?a=1#b`)).toEqual({ path: ECHO, search: '?a=1', hash: '#b' });
    expect(localTargetOf('https://x.test/')).toBeNull();
  });
});

describe('IDX-1360 the rule: the gate notes every cross-folder page load a page caused', () => {
  it('a frame of another folder\'s page from a page is noted; the page\'s own folder, IDX\'s own loads and subresources are not', async () => {
    const fs = { realpath: (p: string) => realpath(p), stat: async (p: string) => { try { return { isFile: (await stat(p)).isFile() }; } catch { return null; } } };
    const noted: string[] = [];
    const allow = { homes, projects: () => [], opened: () => [] };
    const att = `idx-page://${new URL(page(ATT)).host}`;
    const base = { roots, rootOf, allow, crossFolderPage: (u: string) => noted.push(u), ...fs };
    await gateRequest({ ...base, url: router(SIB), resourceType: 'subFrame', initiator: att }); // same tree (rule c): passes, noted
    await gateRequest({ ...base, url: router(OWN), resourceType: 'subFrame', initiator: att }); // own tree: not noted
    await gateRequest({ ...base, url: page(SIB), resourceType: 'mainFrame', initiator: undefined }); // IDX itself: not noted
    expect(noted).toEqual([router(SIB)]);
  });
});

describe('IDX-1360 L2-4: an opaque sender is its folder\'s own only for subresources', () => {
  const self = 'idx-page://' + 'c'.repeat(32);
  it('subresources keep the own-sender case; frames and main frames do not', () => {
    expect(isOwnSender('c'.repeat(32), 'null', self, 'image')).toBe(true);
    expect(isOwnSender('c'.repeat(32), 'null', self, 'xhr')).toBe(false); // L3-5: a sandboxed document's fetch of its folder is not its own
    expect(isOwnSender('c'.repeat(32), 'null', self, 'subFrame')).toBe(false);
    expect(isOwnSender('c'.repeat(32), 'null', self, 'mainFrame')).toBe(false);
    expect(isOwnSender('c'.repeat(32), self, null, 'subFrame')).toBe(true); // a real origin is unchanged
    expect(isOwnSender('c'.repeat(32), undefined, null, 'subFrame')).toBe(true); // IDX itself
  });
  it('the gate: an opaque frame re-pointing a frame at another folder\'s page in place goes through the cross-folder rules', async () => {
    const target = page(ECHO);
    const host = new URL(target).host;
    const approved: string[] = [];
    const fs = { realpath: (p: string) => realpath(p), stat: async (p: string) => { try { return { isFile: (await stat(p)).isFile() }; } catch { return null; } } };
    const allow = { homes, projects: () => [], opened: () => [] };
    // judged with the frame being navigated as the sender (it already shows the echo page): no longer its own sender, so a data file of
    // that folder is no longer served in place into the frame; a page goes through rule (c) as another origin
    const asNavigated = await gateRequest({ url: target.replace('echo.html', 'notes.json'), resourceType: 'subFrame', initiator: 'null', nearestOrigin: `idx-page://${host}`, roots, rootOf, allow, approve: (u) => approved.push(u), ...fs });
    expect(asNavigated).toEqual({ cancel: true });
    // the view now names the document that holds the frame (the attacker's ~/Downloads page): another tree, refused
    const asEmbedder = await gateRequest({ url: target, resourceType: 'subFrame', initiator: 'null', nearestOrigin: `idx-page://${new URL(page(ATT)).host}`, roots, rootOf, allow, approve: (u) => approved.push(u), ...fs });
    expect(asEmbedder).toEqual({ cancel: true });
    expect(approved).toEqual([]);
    // the same opaque frame's own subresources are still its own
    const sub = await gateRequest({ url: target.replace('echo.html', 'notes.json'), resourceType: 'image', initiator: 'null', nearestOrigin: `idx-page://${host}`, roots, rootOf, allow, ...fs });
    expect(sub).toEqual({});
  });
});
