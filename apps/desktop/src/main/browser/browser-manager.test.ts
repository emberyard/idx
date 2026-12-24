import { BROWSER } from '@idx/protocol/config';
import { describe, expect, it } from 'vitest';
import type { Rect } from '../windows/bounds';
import type { DeviceMode, DevToolsMode, ThrottleId } from '../../shared/bridge';
import { BrowserManager, type SavedBrowser, type ViewCallbacks, type ViewHandle, type ViewHost } from './browser-manager';

class FakeView implements ViewHandle {
  loaded: string[] = [];
  loadOpts: Array<{ byPage?: boolean } | undefined> = [];
  bounds: Rect | null = null;
  destroyed = false;
  constructor(public readonly partition: string, public readonly cb: ViewCallbacks) {}
  load(url: string, opts?: { byPage?: boolean }): void { this.loaded.push(url); this.loadOpts.push(opts); }
  url(): string { return this.loaded.at(-1) ?? ''; }
  title(): string { return 'T'; }
  loading(): boolean { return false; }
  canGoBack(): boolean { return this.loaded.length > 1; }
  canGoForward(): boolean { return false; }
  goBack(): void {}
  goForward(): void {}
  reload(): void {}
  dtBounds: Rect | null = null;
  setBounds(r: Rect, dt: Rect | null): void { this.bounds = r; this.dtBounds = dt; }
  png: Buffer | Error = Buffer.from('png');
  capture(): Promise<Buffer> { return this.png instanceof Error ? Promise.reject(this.png) : Promise.resolve(this.png); }
  captureFull(): Promise<Buffer> { return Promise.resolve(Buffer.from('full')); }
  still: { page: string; devtools: string | null } | Error = { page: 'data:image/jpeg;base64,cGFnZQ==', devtools: null };
  snapshot(): Promise<{ page: string; devtools: string | null }> { return this.still instanceof Error ? Promise.reject(this.still) : Promise.resolve(this.still); }
  hardReloads = 0;
  hardReload(): void { this.hardReloads += 1; }
  stops = 0;
  stop(): void { this.stops += 1; }
  selected = '';
  scripts: string[] = [];
  answer = '{"alive":true,"pick":null}';
  annotate(code: string): Promise<string> { this.scripts.push(code); return Promise.resolve(this.answer); }
  runs: string[] = [];
  runAnswer = '{"ok":true}';
  run(code: string): Promise<string> { this.runs.push(code); return Promise.resolve(this.runAnswer); }
  rects: Array<{ x: number; y: number; w: number; h: number; vw: number }> = [];
  captureRect(r: { x: number; y: number; w: number; h: number; vw: number }): Promise<Buffer> { this.rects.push(r); return this.png instanceof Error ? Promise.reject(this.png) : Promise.resolve(Buffer.from('crop')); }
  selection(): Promise<string> { return Promise.resolve(this.selected); }
  zoom = 1;
  setZoom(f: number): void { this.zoom = f; }
  finds: Array<[string, boolean, boolean]> = [];
  find(t: string, f: boolean, n: boolean): void { this.finds.push([t, f, n]); }
  stopFind(): void { this.finds.push(['', false, false]); }
  device: DeviceMode | null = null;
  scale = 1;
  setDevice(d: DeviceMode | null, s: number): void { this.device = d; this.scale = s; }
  throttle: ThrottleId = 'none';
  setThrottle(id: ThrottleId): void { this.throttle = id; }
  devtools: DevToolsMode | null = null;
  setDevTools(m: DevToolsMode | null): void { this.devtools = m; }
  destroy(): void { this.destroyed = true; }
}

class FakeHost implements ViewHost {
  children = new Set<ViewHandle>();
  size = { width: 1400, height: 900 };
  attach(v: ViewHandle): void { this.children.add(v); }
  detach(v: ViewHandle): void { this.children.delete(v); }
  contentSize() { return this.size; }
  zoom = 1;
  zoomFactor(): number { return this.zoom; }
}

function setup(saved?: SavedBrowser) {
  const views: FakeView[] = [];
  const hosts: Record<string, FakeHost> = { w1: new FakeHost(), w2: new FakeHost(), v1: new FakeHost() };
  const emitted: Array<[string, number, string[]]> = [];
  const persisted: SavedBrowser[] = [];
  const keys: string[] = [];
  let n = 0;
  const bm = new BrowserManager({
    createView: (partition, cb) => { const v = new FakeView(partition, cb); views.push(v); return v; },
    hostFor: (id) => hosts[id],
    emitTabs: (e, extra) => { emitted.push([e.projectId, e.tabs.length, extra]); },
    newId: () => `t${++n}`,
    searchUrl: 'https://s/?q=',
    homeUrl: 'about:blank',
    topInset: 52,
    ...(saved ? { saved } : {}),
    persist: (st) => persisted.push(st),
    onKey: (_p, tabId, a) => keys.push(`${tabId}:${a}`),
    onTabClosed: (_p, tabId) => keys.push(`${tabId}:closed`),
  });
  return { bm, views, hosts, emitted, persisted, keys };
}

const RECT = { x: 700, y: 0, width: 700, height: 900 };

describe('BrowserManager', () => {
  it('IDX-65: a new tab is the start page: no view, nothing loaded, nothing attached (never about:blank)', () => {
    const { bm, views, hosts } = setup();
    bm.openTab('p1');
    bm.setPanel('w1', 'p1', RECT);
    expect(views).toHaveLength(0);
    expect(hosts.w1!.children.size).toBe(0);
    expect(bm.list('p1')).toEqual([expect.objectContaining({ id: 't1', projectId: 'p1', active: true, url: '' })]);
  });

  it('opens pages in the project partition, not attached until a panel exists', () => {
    const { bm, views, hosts } = setup();
    bm.openTab('p1', 'localhost:3000');
    expect(views[0]!.partition).toBe('persist:project-p1');
    expect(views[0]!.loaded).toEqual(['http://localhost:3000']);
    expect(hosts.w1!.children.size).toBe(0);
  });

  it('setPanel attaches the active tab clamped below the top bar; null detaches', () => {
    const { bm, views, hosts } = setup();
    bm.openTab('p1', 'a.dev');
    bm.setPanel('w1', 'p1', RECT);
    expect(hosts.w1!.children.has(views[0]!)).toBe(true);
    expect(views[0]!.bounds).toEqual({ x: 700, y: 52, width: 700, height: 848 });
    bm.setPanel('w1', 'p1', null);
    expect(hosts.w1!.children.size).toBe(0);
  });

  it('only one project browser is attached per window', () => {
    const { bm, views, hosts } = setup();
    bm.openTab('p1', 'a.dev');
    bm.openTab('p2', 'b.dev');
    bm.setPanel('w1', 'p1', RECT);
    bm.setPanel('w1', 'p2', RECT);
    expect([...hosts.w1!.children]).toEqual([views[1]]);
  });

  it('switching tabs swaps the attached view', () => {
    const { bm, views, hosts } = setup();
    const t1 = bm.openTab('p1', 'a.dev');
    bm.setPanel('w1', 'p1', RECT);
    bm.openTab('p1', 'example.com');
    expect([...hosts.w1!.children]).toEqual([views[1]]);
    expect(views[1]!.loaded).toEqual(['https://example.com']);
    bm.activate(t1);
    expect([...hosts.w1!.children]).toEqual([views[0]]);
  });

  it('re-clamps on window resize and detaches when the panel becomes empty', () => {
    const { bm, views, hosts } = setup();
    bm.openTab('p1', 'a.dev');
    bm.setPanel('w1', 'p1', RECT);
    hosts.w1!.size = { width: 1000, height: 700 };
    bm.onWindowResized('w1');
    expect(views[0]!.bounds).toEqual({ x: 700, y: 52, width: 300, height: 648 });
    hosts.w1!.size = { width: 600, height: 700 };
    bm.onWindowResized('w1');
    expect(hosts.w1!.children.size).toBe(0);
  });

  it('detaches when the project moves to another window until that window sets a panel', () => {
    const { bm, views, hosts } = setup();
    bm.openTab('p1', 'a.dev');
    bm.setPanel('w1', 'p1', RECT);
    bm.onProjectMoved('p1');
    expect(hosts.w1!.children.size).toBe(0);
    bm.setPanel('w2', 'p1', RECT);
    expect(hosts.w2!.children.has(views[0]!)).toBe(true);
  });

  it('close destroys the view and activates the neighbour', () => {
    const { bm, views } = setup();
    const t1 = bm.openTab('p1', 'a.dev');
    bm.openTab('p1');
    bm.activate(t1);
    bm.closeTab(t1);
    expect(views[0]!.destroyed).toBe(true);
    expect(bm.list('p1')).toEqual([expect.objectContaining({ id: 't2', active: true })]);
  });

  it('navigate normalises input and refuses unsafe schemes; popups open as tabs', () => {
    const { bm, views } = setup();
    const t1 = bm.openTab('p1', 'a.dev');
    bm.navigate(t1, 'localhost:3000');
    bm.navigate(t1, 'javascript:alert(1)');
    expect(views[0]!.loaded).toEqual(['https://a.dev', 'http://localhost:3000']);
    views[0]!.cb.onOpenUrl('https://popup.dev');
    expect(bm.list('p1').map((t) => t.id)).toEqual(['t1', 't2']);
    expect(bm.projectOf('t2')).toBe('p1');
  });

  it('page popups to file:/javascript: never become tabs; smuggled schemes are refused', () => {
    const { bm, views } = setup();
    const t1 = bm.openTab('p1', 'a.dev');
    views[0]!.cb.onOpenUrl('file:///etc/passwd');
    views[0]!.cb.onOpenUrl('java\tscript:alert(1)');
    expect(bm.list('p1').map((t) => t.id)).toEqual([t1]);
    bm.navigate(t1, 'java\nscript:alert(1)');
    bm.navigate(t1, 'java\tscript:alert(1)');
    expect(views[0]!.loaded).toEqual(['https://a.dev']);
  });
});

describe('capture (attach page screenshot, audit Later)', () => {
  it('returns the tab\'s PNG; null for an unknown tab or a failed capture', async () => {
    const { bm, views } = setup();
    const id = bm.openTab('p1', 'localhost:3000');
    expect(await bm.capture(id)).toEqual(Buffer.from('png'));
    views[0]!.png = new Error('gone');
    expect(await bm.capture(id)).toBeNull();
    expect(await bm.capture('nope')).toBeNull();
  });
});

describe('v0.1.6 regression: the page never stays over other UI', () => {
  it('browser showing a page -> New chat (front project changes) -> no native view attached', () => {
    const { bm, hosts } = setup();
    bm.openTab('p1', 'localhost:3000');
    bm.setPanel('w1', 'p1', RECT);
    expect(hosts.w1!.children.size).toBe(1);
    // New chat: a new quick-chat project is in front; the panel's hide may never arrive (it failed the ownership check).
    bm.onWindowFront('w1', 'p-new-chat');
    expect(hosts.w1!.children.size).toBe(0);
    expect(bm.attachedIn('w1')).toEqual([]);
  });
  it('going Home (no front project) detaches; the front project keeps its page', () => {
    const { bm, hosts } = setup();
    bm.openTab('p1', 'a.dev');
    bm.setPanel('w1', 'p1', RECT);
    bm.onWindowFront('w1', 'p1');
    expect(hosts.w1!.children.size).toBe(1);
    bm.onWindowFront('w1', null);
    expect(hosts.w1!.children.size).toBe(0);
  });
  it('clearPanel only clears the sender window\'s own placement', () => {
    const { bm, hosts } = setup();
    bm.openTab('p1', 'a.dev');
    bm.setPanel('w1', 'p1', RECT);
    bm.clearPanel('w2', 'p1');
    expect(hosts.w1!.children.size).toBe(1);
    bm.clearPanel('w1', 'p1');
    expect(hosts.w1!.children.size).toBe(0);
  });
});

describe('IDX-65 controls', () => {
  it('zoom steps, find, hard reload, throttle, console counts', () => {
    const { bm, views } = setup();
    const id = bm.openTab('p1', 'a.dev');
    bm.command(id, { type: 'zoom', dir: 'in' });
    expect(views[0]!.zoom).toBe(1.1);
    bm.command(id, { type: 'zoom', dir: 'out' });
    bm.command(id, { type: 'zoom', dir: 'out' });
    expect(views[0]!.zoom).toBe(0.9);
    bm.command(id, { type: 'zoom', dir: 'reset' });
    expect(bm.list('p1')[0]!.zoom).toBe(1);
    bm.command(id, { type: 'find', text: 'hello', forward: true, next: false });
    views[0]!.cb.onFound({ active: 1, matches: 3 });
    expect(bm.list('p1')[0]!.find).toEqual({ text: 'hello', active: 1, matches: 3 });
    bm.command(id, { type: 'stopFind' });
    expect(bm.list('p1')[0]!.find).toBeNull();
    bm.command(id, { type: 'hardReload' });
    expect(views[0]!.hardReloads).toBe(1);
    bm.command(id, { type: 'stop' }); // IDX-527: Stop while loading
    expect(views[0]!.stops).toBe(1);
    bm.command(id, { type: 'throttle', id: 'slow3g' });
    expect(views[0]!.throttle).toBe('slow3g');
    views[0]!.cb.onConsole({ level: 'error', message: 'boom', source: 'a.js', line: 1, at: 1 });
    views[0]!.cb.onConsole({ level: 'warning', message: 'hmm', source: 'a.js', line: 2, at: 2 });
    views[0]!.cb.onConsole({ level: 'info', message: 'hi', source: 'a.js', line: 3, at: 3 });
    expect(bm.list('p1')[0]).toEqual(expect.objectContaining({ errors: 1, warnings: 1 }));
    expect(bm.consoleOf(id)).toHaveLength(3);
    bm.command(id, { type: 'clearConsole' });
    expect(bm.list('p1')[0]).toEqual(expect.objectContaining({ errors: 0, warnings: 0 }));
  });
  it('IDX-657: opening an address the project already has goes to that tab (a file is read again); an empty new tab and another file stay new', () => {
    const { bm, views } = setup();
    bm.setPanel('w1', 'p1', RECT);
    const a = bm.openTab('p1', 'file:///Users/me/r/report.html');
    const b = bm.openTab('p1', 'http://localhost:3000/');
    let reloads = 0;
    views[0]!.reload = () => { reloads += 1; };
    expect(bm.openTab('p1', 'file:///Users/me/r/report.html')).toBe(a);
    expect(bm.list('p1').find((t) => t.active)?.id).toBe(a);
    expect(reloads).toBe(1);
    expect(bm.openTab('p1', 'localhost:3000')).toBe(b); // typed the short way: same page
    expect(bm.list('p1')).toHaveLength(2);
    expect(bm.openTab('p2', 'http://localhost:3000/')).not.toBe(b); // another project has its own tabs
    expect(bm.openTab('p1')).not.toBe(a);
    const files = bm.list('p1').length;
    bm.openTab('p1', 'file:///Users/me/r/other.html');
    expect(bm.list('p1')).toHaveLength(files + 1); // another file is a new tab
  });
  it('IDX-556: still() is the page as placed now, its rect in renderer CSS px; docked DevTools come too; off screen or failing = null', async () => {
    const { bm, views, hosts } = setup();
    hosts.w1!.zoom = 1.25;
    const id = bm.openTab('p1', 'http://localhost:3000');
    expect(await bm.still(id)).toBeNull(); // not placed yet
    bm.setPanel('w1', 'p1', { x: 600, y: 100, width: 400, height: 500 });
    // Placed at 750,125 750x... in window DIP (zoom 1.25): the renderer gets its own CSS px back.
    expect(await bm.still(id)).toEqual({ page: { src: 'data:image/jpeg;base64,cGFnZQ==', rect: { x: 600, y: 100, width: 400, height: 500 } }, devtools: null });
    bm.command(id, { type: 'devtools', mode: 'bottom' });
    views[0]!.still = { page: 'data:image/jpeg;base64,cA==', devtools: 'data:image/jpeg;base64,ZA==' };
    const s = await bm.still(id);
    expect(s?.devtools?.src).toBe('data:image/jpeg;base64,ZA==');
    expect(s!.page.rect.height + s!.devtools!.rect.height).toBeCloseTo(500, 0);
    expect(s!.devtools!.rect.y).toBeCloseTo(s!.page.rect.y + s!.page.rect.height, 0);
    views[0]!.still = { page: '', devtools: null };
    expect(await bm.still(id)).toBeNull(); // an empty capture is no still
    views[0]!.still = new Error('gone');
    expect(await bm.still(id)).toBeNull();
    bm.setPanel('w1', 'p1', null);
    views[0]!.still = { page: 'data:image/jpeg;base64,cA==', devtools: null };
    expect(await bm.still(id)).toBeNull(); // hidden: nothing on screen to stand in for
    expect(await bm.still('nope')).toBeNull();
  });
  it('IDX-516: annotate runs the page script, reports a gone script or a failing read as not alive, and the shot hides the overlay around the crop', async () => {
    const { bm, views } = setup();
    bm.setPanel('w1', 'p1', { x: 0, y: 0, width: 700, height: 900 });
    const id = bm.openTab('p1', 'http://localhost:3000');
    const v = views[0]!;
    expect(await bm.annotate(id, 'start')).toEqual({ alive: true, pick: null });
    expect(v.scripts.at(-1)).toContain('data-idx-annotate');
    v.answer = JSON.stringify({ alive: true, pick: { view: { x: 1, y: 2, w: 3, h: 4 } }, esc: true });
    expect(await bm.annotate(id, 'take')).toMatchObject({ alive: true, esc: true, pick: { view: { x: 1, y: 2, w: 3, h: 4 } } });
    v.answer = '{"alive":false,"pick":null}';
    expect((await bm.annotate(id, 'take')).alive).toBe(false);
    v.answer = 'not json';
    expect(await bm.annotate(id, 'take')).toEqual({ alive: false, pick: null });
    expect(await bm.annotate('nope', 'take')).toEqual({ alive: false, pick: null });
    v.scripts.length = 0;
    const box = { x: 5, y: 6, w: 70, h: 80, vw: 900 };
    expect((await bm.annotateShot(id, box))?.toString()).toBe('crop');
    expect(v.rects).toEqual([box]);
    expect(v.scripts.map((c) => (c.includes('setVisible(false)') ? 'hide' : c.includes('setVisible(true)') ? 'show' : '?'))).toEqual(['hide', 'show']);
    v.png = new Error('no frame');
    expect(await bm.annotateShot(id, box)).toBeNull();
    expect(v.scripts.at(-1)).toContain('setVisible(true)'); // the overlay always comes back
  });
  it('IDX-559: selectionOf reads the page selection; an unknown tab, no view or a failing read is empty', async () => {
    const { bm, views } = setup();
    bm.setPanel('w1', 'p1', { x: 0, y: 0, width: 700, height: 900 });
    const id = bm.openTab('p1', 'http://localhost:3000');
    views[0]!.selected = 'chosen text';
    expect(await bm.selectionOf(id)).toBe('chosen text');
    expect(await bm.selectionOf('nope')).toBe('');
    views[0]!.selection = () => Promise.reject(new Error('gone'));
    expect(await bm.selectionOf(id)).toBe('');
  });
  it('device mode renders the device viewport scaled to fit, centred; docked DevTools take the bottom', () => {
    const { bm, views } = setup();
    const id = bm.openTab('p1', 'a.dev');
    bm.setPanel('w1', 'p1', RECT); // 700 x 848 below the top bar
    const iphone: DeviceMode = { id: 'iphone', width: 390, height: 844, dpr: 3, mobile: true, touch: true, rotated: false };
    bm.command(id, { type: 'device', device: iphone });
    expect(views[0]!.device).toEqual(iphone);
    expect(views[0]!.scale).toBe(1);
    expect(views[0]!.bounds).toEqual({ x: 700 + 155, y: 52 + 2, width: 390, height: 844 });
    bm.command(id, { type: 'devtools', mode: 'bottom' });
    expect(views[0]!.devtools).toBe('bottom');
    expect(views[0]!.dtBounds!.y + views[0]!.dtBounds!.height).toBe(900);
    expect(views[0]!.scale).toBeLessThan(1);
    bm.command(id, { type: 'device', device: null });
    expect(views[0]!.device).toBeNull();
  });
  it('page-focused keys: zoom/reload handled in main, find/address go to the panel', () => {
    const { bm, views, keys } = setup();
    const id = bm.openTab('p1', 'a.dev');
    views[0]!.cb.onKey('zoomIn');
    expect(views[0]!.zoom).toBe(1.1);
    views[0]!.cb.onKey('find');
    views[0]!.cb.onKey('popOut');
    expect(keys).toEqual([`${id}:find`, `${id}:popOut`]);
  });
});

describe('IDX-65 pop-out', () => {
  it('a popped tab shows only in its view window; tabs events reach that window; closing it docks back', () => {
    const { bm, views, hosts, emitted } = setup();
    const id = bm.openTab('p1', 'a.dev');
    bm.setPanel('w1', 'p1', RECT);
    bm.setTabPanel('v1', id, { x: 0, y: 0, width: 600, height: 800 });
    expect(hosts.w1!.children.size).toBe(0);
    expect(hosts.v1!.children.has(views[0]!)).toBe(true);
    expect(bm.list('p1')[0]!.poppedWindowId).toBe('v1');
    expect(emitted.at(-1)![2]).toEqual(['v1']);
    bm.onWindowClosed('v1');
    expect(hosts.w1!.children.has(views[0]!)).toBe(true);
    expect(bm.list('p1')[0]!.poppedWindowId).toBeNull();
  });
  it('closing a popped-out tab tells main (its view window and row must go: no orphan window)', () => {
    const { bm, keys } = setup();
    const id = bm.openTab('p1', 'a.dev');
    bm.setTabPanel('v1', id, { x: 0, y: 0, width: 600, height: 800 });
    bm.closeTab(id);
    expect(keys).toContain(`${id}:closed`);
  });
});

describe('IDX-527 start page and search settings', () => {
  it('a new tab opens the start page setting; empty = IDX start page (nothing loaded)', () => {
    const { bm } = setup();
    bm.setPrefs({ searchUrl: 'https://www.google.com/search?q={query}', startUrl: 'https://www.google.com' });
    const id = bm.openTab('p1');
    expect(bm.list('p1').find((t) => t.id === id)!.url).toBe('https://www.google.com');
    bm.setPrefs({ searchUrl: 'https://www.google.com/search?q={query}', startUrl: '' });
    const id2 = bm.openTab('p1');
    expect(bm.list('p1').find((t) => t.id === id2)!.url).toBe('');
  });
  it('typed text that is not an address is searched with the configured engine', () => {
    const { bm } = setup();
    bm.setPrefs({ searchUrl: 'https://www.google.com/search?q={query}', startUrl: '' });
    const id = bm.openTab('p1', 'how to center a div');
    expect(bm.list('p1').find((t) => t.id === id)!.url).toBe('https://www.google.com/search?q=how%20to%20center%20a%20div');
    bm.navigate(id, 'javascript:alert(1)');
    expect(bm.list('p1').find((t) => t.id === id)!.error?.kind).toBe('blocked');
  });
});

describe('IDX-527 page state', () => {
  it('names when the page last committed a navigation, and remembers local files as recent', () => {
    const { bm, views } = setup();
    const id = bm.openTab('p1', 'localhost:5173');
    expect(bm.list('p1')[0]!.loadedAt).toBeNull();
    const before = Date.now();
    views[0]!.cb.onNavigated('http://localhost:5173/');
    expect(bm.list('p1')[0]!.loadedAt).toBeGreaterThanOrEqual(before);
    views[0]!.cb.onNavigated('file:///Users/me/report.html');
    expect(bm.state('p1').recent).toEqual(['file:///Users/me/report.html', 'http://localhost:5173/']);
    expect(id).toBeTruthy();
  });
});

describe('IDX-631 Recent privacy', () => {
  it('never records a sign-in or OAuth page, and drops query strings and fragments; a search keeps only its text', () => {
    const { bm, views, persisted } = setup();
    bm.setPrefs({ searchUrl: 'https://www.google.com/search?q={query}', startUrl: '' });
    bm.openTab('p1', 'localhost:5173');
    const nav = (u: string) => views[0]!.cb.onNavigated(u);
    nav('https://id.atlassian.com/login?continue=https%3A%2F%2Fx.atlassian.net%2Fwiki&token=abc');
    nav('https://accounts.google.com/v3/signin/identifier?continue=https://mail.google.com&flowName=x');
    nav('https://example.com/oauth2/v1/authorize?client_id=1&response_type=code');
    nav('https://www.google.com/search?q=vite+config&sca_esv=123&ei=tracking#ip=1');
    nav('https://docs.example.com/guide?utm_source=x&session=secret#part');
    nav('http://localhost:5173/login?next=/x');
    const recent = bm.state('p1').recent;
    expect(recent).toEqual(['http://localhost:5173/login', 'https://docs.example.com/guide', 'https://www.google.com/search?q=vite%20config']);
    const disk = JSON.stringify(persisted.at(-1));
    for (const bad of ['atlassian', 'accounts.google', 'authorize', 'token', 'secret', 'utm_', 'sca_esv', 'continue=']) expect(disk).not.toContain(bad);
  });

  it('cleans a list saved by an older version once on start and saves it, keeping the tabs and other projects', () => {
    const saved: SavedBrowser = {
      p1: {
        tabs: [{ id: 'k1', url: 'https://example.com/a?x=1', title: 'A', zoom: 1, device: null, throttle: 'none' }],
        activeId: 'k1',
        recent: ['https://id.atlassian.com/login?continue=abc', 'https://example.com/a?x=1', 'https://example.com/a?x=2', 'file:///Users/me/r.html', 'http://localhost:3000/'],
      },
      p2: { tabs: [], activeId: null, recent: ['http://localhost:4000/'] },
    };
    const { bm, persisted } = setup(JSON.parse(JSON.stringify(saved)) as SavedBrowser);
    expect(bm.state('p1').recent).toEqual(['https://example.com/a', 'file:///Users/me/r.html', 'http://localhost:3000/']);
    expect(bm.state('p2').recent).toEqual(['http://localhost:4000/']);
    expect(persisted).toHaveLength(1);
    expect(persisted[0]!.p1!.tabs.map((t) => t.url)).toEqual(['https://example.com/a?x=1']);
    expect(persisted[0]!.p2!.recent).toEqual(['http://localhost:4000/']);
  });

  it('a clean saved list is left alone (no write on start)', () => {
    const { persisted } = setup({ p1: { tabs: [], activeId: null, recent: ['http://localhost:3000/', 'https://example.com/a'] } });
    expect(persisted).toHaveLength(0);
  });

  it('IDX-638: Clear recent empties one project\'s list and saves; its tabs and other projects stay; nothing to clear = no write', () => {
    const { bm, persisted } = setup({
      p1: { tabs: [{ id: 'k1', url: 'https://example.com/a', title: 'A', zoom: 1, device: null, throttle: 'none' }], activeId: 'k1', recent: ['https://example.com/a', 'http://localhost:3000/'] },
      p2: { tabs: [], activeId: null, recent: ['http://localhost:4000/'] },
    });
    bm.clearRecent('p1');
    expect(bm.state('p1').recent).toEqual([]);
    expect(bm.state('p2').recent).toEqual(['http://localhost:4000/']);
    const last = persisted.at(-1)!;
    expect(last.p1!.tabs.map((t) => t.url)).toEqual(['https://example.com/a']);
    expect(last.p2!.recent).toEqual(['http://localhost:4000/']);
    const writes = persisted.length;
    bm.clearRecent('p1');
    expect(persisted).toHaveLength(writes);
  });
});

describe('IDX-65 persistence', () => {
  it('tabs, active tab, zoom, device and recents round-trip; restored tabs load on first show', () => {
    const a = setup();
    const t1 = a.bm.openTab('p1', 'localhost:5173');
    a.views[0]!.cb.onNavigated('http://localhost:5173/');
    a.bm.command(t1, { type: 'zoom', dir: 'in' });
    const dev: DeviceMode = { id: 'iphone', width: 390, height: 844, dpr: 3, mobile: true, touch: true, rotated: false };
    a.bm.command(t1, { type: 'device', device: dev });
    a.bm.openTab('p1');
    const saved = a.persisted.at(-1)!;
    expect(saved.p1!.tabs).toHaveLength(2);
    expect(saved.p1!.recent).toEqual(['http://localhost:5173/']);

    const b = setup(JSON.parse(JSON.stringify(saved)) as SavedBrowser);
    expect(b.bm.list('p1').map((t) => [t.id, t.url, t.zoom, t.device?.id ?? null, t.active])).toEqual([
      [t1, 'http://localhost:5173', 1.1, 'iphone', false],
      ['t2', '', 1, null, true],
    ]);
    expect(b.bm.state('p1').recent).toEqual(['http://localhost:5173/']);
    expect(b.views).toHaveLength(0);
    b.bm.activate(t1);
    b.bm.setPanel('w1', 'p1', RECT);
    expect(b.views[0]!.loaded).toEqual(['http://localhost:5173']);
    expect(b.views[0]!.zoom).toBe(1.1);
    expect(b.views[0]!.device?.id).toBe('iphone');
  });
});

describe('ticket 341: moving a tab in the strip', () => {
  const order = (bm: BrowserManager, p = 'p1') => bm.list(p).map((t) => t.id);
  it('moves one place or next to another tab; the active tab stays active; the others keep their order; it is saved and survives a restart', () => {
    const a = setup();
    const t1 = a.bm.openTab('p1', 'a.dev');
    const t2 = a.bm.openTab('p1', 'b.dev');
    const t3 = a.bm.openTab('p1', 'c.dev');
    a.bm.activate(t2);
    a.bm.moveTab(t3, { by: -1 });
    expect(order(a.bm)).toEqual([t1, t3, t2]);
    a.bm.moveTab(t1, { after: t2 });
    expect(order(a.bm)).toEqual([t3, t2, t1]);
    expect(a.bm.list('p1').find((t) => t.active)?.id).toBe(t2);
    const saved = a.persisted.at(-1)!;
    expect(saved.p1!.tabs.map((t) => t.id)).toEqual([t3, t2, t1]);
    const b = setup(JSON.parse(JSON.stringify(saved)) as SavedBrowser);
    expect(order(b.bm)).toEqual([t3, t2, t1]);
  });
  it('a move that is no move (an end, itself, a tab of another project, an unknown tab) changes and saves nothing', () => {
    const a = setup();
    const t1 = a.bm.openTab('p1', 'a.dev');
    const t2 = a.bm.openTab('p1', 'b.dev');
    const other = a.bm.openTab('p2', 'z.dev');
    const saves = a.persisted.length;
    a.bm.moveTab(t1, { by: -1 });
    a.bm.moveTab(t2, { by: 1 });
    a.bm.moveTab(t1, { before: t1 });
    a.bm.moveTab(t1, { before: other });
    a.bm.moveTab('nope', { by: 1 });
    expect(order(a.bm)).toEqual([t1, t2]);
    expect(order(a.bm, 'p2')).toEqual([other]);
    expect(a.persisted.length).toBe(saves);
  });
});

describe('ticket 524: failed, refused and empty loads', () => {
  const shown = (bm: BrowserManager) => bm.list('p1')[0]!;

  it('a failed main-frame load puts an error on the tab, takes the page off the panel, and keeps the address asked for', () => {
    const { bm, views, hosts } = setup();
    const id = bm.openTab('p1', 'https://users/rahulsoni/x.html');
    bm.setPanel('w1', 'p1', RECT);
    expect(hosts['w1']!.children.size).toBe(1);
    views[0]!.cb.onLoadFailed(-105, 'ERR_NAME_NOT_RESOLVED', 'https://users/rahulsoni/x.html');
    expect(shown(bm).error).toEqual({ kind: 'dns', url: 'https://users/rahulsoni/x.html', code: -105, detail: 'ERR_NAME_NOT_RESOLVED' });
    expect(shown(bm).url).toBe('https://users/rahulsoni/x.html');
    expect(hosts['w1']!.children.size).toBe(0); // never a white native page over the explanation
    expect(bm.attachedIn('w1')).toEqual([]);
    expect(id).toBe('t1');
  });

  it('classifies a missing file, a refused connection, a bad certificate; -3 (aborted) is ignored', () => {
    const { bm, views } = setup();
    bm.openTab('p1', '/tmp/gone.html');
    expect(views[0]!.loaded).toEqual(['file:///tmp/gone.html']);
    views[0]!.cb.onLoadFailed(-3, 'ERR_ABORTED', 'file:///tmp/gone.html');
    expect(shown(bm).error).toBeNull();
    views[0]!.cb.onLoadFailed(-6, 'ERR_FILE_NOT_FOUND', 'file:///tmp/gone.html');
    expect(shown(bm).error?.kind).toBe('notFound');
    views[0]!.cb.onLoadFailed(-102, 'ERR_CONNECTION_REFUSED', 'http://localhost:1/');
    expect(shown(bm).error?.kind).toBe('refused');
    views[0]!.cb.onLoadFailed(-201, 'ERR_CERT_DATE_INVALID', 'https://x.dev/');
    expect(shown(bm).error?.kind).toBe('cert');
  });

  it('a new navigation clears the error and puts the page back on the panel', () => {
    const { bm, views, hosts } = setup();
    const id = bm.openTab('p1', 'localhost:3000');
    bm.setPanel('w1', 'p1', RECT);
    views[0]!.cb.onLoadFailed(-102, 'ERR_CONNECTION_REFUSED', 'http://localhost:3000/');
    expect(hosts['w1']!.children.size).toBe(0);
    bm.navigate(id, 'localhost:3000'); // Try again
    expect(shown(bm).error).toBeNull();
    expect(hosts['w1']!.children.size).toBe(1);
    views[0]!.cb.onLoadFailed(-102, 'ERR_CONNECTION_REFUSED', 'http://localhost:3000/');
    views[0]!.cb.onLoadStart(); // a reload from the keyboard
    expect(shown(bm).error).toBeNull();
  });

  it('ticket 1863: a page whose process died says so, keeps its address, and Try again loads it', () => {
    const { bm, views, hosts } = setup();
    const id = bm.openTab('p1', 'localhost:3000');
    bm.setPanel('w1', 'p1', RECT);
    views[0]!.cb.onCrashed();
    expect(shown(bm).error).toEqual({ kind: 'crashed', url: 'http://localhost:3000', code: null, detail: '' });
    expect(hosts['w1']!.children.size).toBe(0);
    bm.navigate(id, shown(bm).error!.url);
    expect(shown(bm).error).toBeNull();
    expect(hosts['w1']!.children.size).toBe(1);
  });

  it('an empty page after load is an error of kind blank', () => {
    const { bm, views } = setup();
    bm.openTab('p1', 'localhost:3000');
    views[0]!.cb.onBlank('http://localhost:3000/');
    expect(shown(bm).error).toEqual({ kind: 'blank', url: 'http://localhost:3000/', code: null, detail: '' });
  });

  it('opening a file tab that failed reads it again', () => {
    const { bm, views } = setup();
    bm.setPanel('w1', 'p1', RECT);
    const id = bm.openTab('p1', 'file:///tmp/gone.html');
    views[0]!.cb.onLoadFailed(-6, 'ERR_FILE_NOT_FOUND', 'file:///tmp/gone.html');
    let reloads = 0;
    views[0]!.reload = () => { reloads += 1; };
    expect(bm.openTab('p1', '/tmp/gone.html')).toBe(id);
    expect(reloads).toBe(1);
  });

  it('a navigation clears that tab\'s console and find', () => {
    const { bm, views } = setup();
    const id = bm.openTab('p1', 'http://localhost:3000');
    bm.setPanel('w1', 'p1', RECT);
    views[0]!.cb.onConsole({ level: 'error', message: 'boom', source: 'a.js', line: 1, at: 1 });
    bm.command(id, { type: 'find', text: 'hello', forward: true, next: false });
    views[0]!.cb.onFound({ active: 1, matches: 1 });
    views[0]!.cb.onNavigated('http://localhost:3000/next');
    expect(bm.consoleOf(id)).toEqual([]);
    expect(bm.list('p1')[0]).toEqual(expect.objectContaining({ errors: 0, warnings: 0, find: null }));
  });

  it('a page that has something to show drops a blank error and puts the view back', () => {
    const { bm, views, hosts } = setup();
    bm.openTab('p1', 'localhost:3000');
    bm.setPanel('w1', 'p1', RECT);
    views[0]!.cb.onBlank('http://localhost:3000/');
    expect(hosts['w1']!.children.size).toBe(0);
    views[0]!.cb.onNotBlank?.('http://localhost:3000/');
    expect(shown(bm).error).toBeNull();
    expect(hosts['w1']!.children.size).toBe(1);
    views[0]!.cb.onLoadFailed(-6, 'ERR_FILE_NOT_FOUND', 'file:///tmp/gone.html');
    views[0]!.cb.onNotBlank?.('file:///tmp/gone.html');
    expect(shown(bm).error?.kind).toBe('notFound');
  });

  it('an empty-page report never overwrites a failure already shown (an error page also finishes loading)', () => {
    const { bm, views } = setup();
    bm.openTab('p1', '/tmp/gone.html');
    views[0]!.cb.onLoadFailed(-6, 'ERR_FILE_NOT_FOUND', 'file:///tmp/gone.html');
    views[0]!.cb.onBlank('file:///tmp/gone.html');
    expect(shown(bm).error?.kind).toBe('notFound');
  });

  it('a blocked or unsupported address is explained, not ignored; nothing is loaded and nothing is saved from it', () => {
    const { bm, views, persisted } = setup();
    const id = bm.openTab('p1', 'a.dev');
    bm.navigate(id, 'javascript:alert(1)');
    expect(shown(bm).error).toEqual({ kind: 'blocked', url: 'javascript:alert(1)', code: null, detail: '' });
    expect(views[0]!.loaded).toEqual(['https://a.dev']);
    expect(persisted.at(-1)?.['p1']?.tabs[0]?.url).toBe('https://a.dev'); // the page behind it, not the script
    bm.navigate(id, 'smb://server/share');
    expect(shown(bm).error).toMatchObject({ kind: 'unsupported', url: 'smb://server/share' });
    bm.navigate(id, 'b.dev');
    expect(shown(bm).error).toBeNull();
    expect(views[0]!.loaded).toEqual(['https://a.dev', 'https://b.dev']);
  });

  it('a new tab opened on a blocked address shows the explanation, with no view at all', () => {
    const { bm, views } = setup();
    bm.openTab('p1', 'data:text/html,<h1>x</h1>');
    expect(views).toHaveLength(0);
    expect(shown(bm).error?.kind).toBe('blocked');
  });

  it('~ in a typed address uses the home folder given to the manager', () => {
    const views: ViewHandle[] = [];
    const bm = new BrowserManager({
      createView: (p, cb) => { const v = new FakeView(p, cb); views.push(v); return v; }, hostFor: () => undefined, emitTabs: () => {}, newId: () => 'x1',
      searchUrl: 's', homeUrl: 'about:blank', topInset: 0, homeDir: '/Users/me',
    });
    bm.openTab('p1', '~/Reports/a b.html');
    expect((views[0] as FakeView).loaded).toEqual(['file:///Users/me/Reports/a%20b.html']);
  });

  it('a restored tab whose page was an error page is never saved with the chrome-error address', () => {
    const { bm, views, persisted } = setup();
    bm.openTab('p1', 'a.dev');
    views[0]!.cb.onNavigated('chrome-error://chromewebdata/');
    expect(persisted.at(-1)?.['p1']?.tabs[0]?.url).toBe('https://a.dev');
  });
});

describe('drive', () => {
  const ask = (over: Partial<{ id: string; projectId: string; op: 'open' | 'back' | 'read' | 'click' | 'type'; url?: string; selector?: string; text?: string; tabId?: string }>) =>
    ({ id: 'd1', projectId: 'p1', op: 'read' as const, ...over });

  it('opens a page, refuses a blocked address, and clicks by selector', async () => {
    const { bm, views } = setup();
    const opened = await bm.drive(ask({ op: 'open', url: 'localhost:3000' }));
    expect(opened.ok).toBe(true);
    expect(views[0]!.loaded).toEqual(['http://localhost:3000']);
    expect(opened).toMatchObject({ tabId: 't1', url: 'http://localhost:3000' });
    const blocked = await bm.drive(ask({ op: 'open', url: 'javascript:alert(1)' }));
    expect(blocked).toMatchObject({ ok: false, error: expect.stringContaining('blocked') });
    expect(views).toHaveLength(1);
    // A refused address is its own tab in front. The click names the page that opened.
    views[0]!.runAnswer = '{"ok":true,"text":"Go"}';
    const openedTab = opened.tabId;
    const clicked = await bm.drive(ask({ op: 'click', ...(openedTab !== undefined ? { tabId: openedTab } : {}), selector: '");alert(1);//' }));
    expect(clicked).toMatchObject({ ok: true, text: 'Go' });
    expect(views[0]!.runs.at(-1)).toContain(JSON.stringify('");alert(1);//'));
    views[0]!.runAnswer = '{"ok":false,"error":"No element matches that selector."}';
    const missed = await bm.drive(ask({ op: 'click', ...(openedTab !== undefined ? { tabId: openedTab } : {}), selector: '#missing' }));
    expect(missed.ok).toBe(false);
    expect(missed.error).toContain('No element');
  });

  it('read with no page says so', async () => {
    const { bm } = setup();
    const none = await bm.drive(ask({ op: 'read' }));
    expect(none.ok).toBe(false);
    expect(none.error).toContain('No browser tab');
  });
  it('IDX-1360 (L3-4): a tab a page moved elsewhere is saved as page-reached and restored without the owner\'s rights; the owner\'s own address is not', () => {
    const { bm, views, persisted } = setup();
    bm.openTab('p1', 'file:///Users/me/r/report.html');
    views[0]!.cb.onNavigated('file:///Users/me/r/report.html');
    expect(persisted.at(-1)!.p1!.tabs[0]!.byPage).toBeUndefined();
    views[0]!.loaded.push('file:///Users/me/other/page.html'); // the view is there now (its URL wins)
    views[0]!.cb.onNavigated('file:///Users/me/other/page.html');
    const saved = persisted.at(-1)!;
    expect(saved.p1!.tabs[0]).toEqual(expect.objectContaining({ url: 'file:///Users/me/other/page.html', byPage: true }));
    // after a restart: the restored tab loads with byPage (the view strips query and hash and grants nothing)
    const r = setup(JSON.parse(JSON.stringify(saved)) as SavedBrowser);
    r.bm.setPanel('w1', 'p1', RECT);
    expect(r.views[0]!.loaded).toEqual(['file:///Users/me/other/page.html']);
    expect(r.views[0]!.loadOpts).toEqual([{ byPage: true }]);
    // the owner loading an address again makes it the owner's
    r.bm.navigate(r.bm.list('p1')[0]!.id, 'file:///Users/me/other/page.html');
    expect(r.views[0]!.loadOpts.at(-1)).toBeUndefined();
    r.views[0]!.cb.onNavigated('file:///Users/me/other/page.html');
    expect(r.persisted.at(-1)!.p1!.tabs[0]!.byPage).toBeUndefined();
  });
});

describe('ticket 1919: pages nobody is looking at are let go', () => {
  it('keeps the tab and its address, frees the page, and loads it again when shown', () => {
    const views: FakeView[] = [];
    const bm = new BrowserManager({
      createView: (p, cb) => { const v = new FakeView(p, cb); views.push(v); return v; }, hostFor: () => undefined, emitTabs: () => {}, newId: () => 'x1',
      searchUrl: 's', homeUrl: 'about:blank', topInset: 0, homeDir: '/Users/me', isProjectOpen: () => false,
    });
    bm.openTab('p1', 'http://localhost:5173/');
    bm.release(Date.now() + BROWSER.release.closedAfterMs / 2);
    expect(views[0]!.destroyed).toBe(false);
    bm.release(Date.now() + BROWSER.release.closedAfterMs + 1);
    expect(views[0]!.destroyed).toBe(true);
    expect(bm.list('p1').map((t) => t.url)).toEqual(['http://localhost:5173/']);
    void bm.drive({ id: 'r', projectId: 'p1', op: 'read', tabId: 'x1' } as never);
    expect(views[1]!.loaded).toEqual(['http://localhost:5173/']);
  });
});
