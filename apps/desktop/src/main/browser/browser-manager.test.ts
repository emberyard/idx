import { describe, expect, it } from 'vitest';
import type { Rect } from '../windows/bounds';
import { BrowserManager, type ViewCallbacks, type ViewHandle, type ViewHost } from './browser-manager';

class FakeView implements ViewHandle {
  loaded: string[] = [];
  bounds: Rect | null = null;
  destroyed = false;
  constructor(public readonly partition: string, public readonly cb: ViewCallbacks) {}
  load(url: string): void { this.loaded.push(url); }
  url(): string { return this.loaded.at(-1) ?? ''; }
  title(): string { return 'T'; }
  loading(): boolean { return false; }
  canGoBack(): boolean { return this.loaded.length > 1; }
  canGoForward(): boolean { return false; }
  goBack(): void {}
  goForward(): void {}
  reload(): void {}
  setBounds(r: Rect): void { this.bounds = r; }
  png: Buffer | Error = Buffer.from('png');
  capture(): Promise<Buffer> { return this.png instanceof Error ? Promise.reject(this.png) : Promise.resolve(this.png); }
  destroy(): void { this.destroyed = true; }
}

class FakeHost implements ViewHost {
  children = new Set<ViewHandle>();
  size = { width: 1400, height: 900 };
  attach(v: ViewHandle): void { this.children.add(v); }
  detach(v: ViewHandle): void { this.children.delete(v); }
  contentSize() { return this.size; }
  zoomFactor(): number { return 1; }
}

function setup() {
  const views: FakeView[] = [];
  const hosts: Record<string, FakeHost> = { w1: new FakeHost(), w2: new FakeHost() };
  const emitted: Array<[string, number]> = [];
  let n = 0;
  const bm = new BrowserManager({
    createView: (partition, cb) => { const v = new FakeView(partition, cb); views.push(v); return v; },
    hostFor: (id) => hosts[id],
    emitTabs: (projectId, tabs) => { emitted.push([projectId, tabs.length]); },
    newId: () => `t${++n}`,
    searchUrl: 'https://s/?q=',
    homeUrl: 'about:blank',
    topInset: 52,
  });
  return { bm, views, hosts, emitted };
}

const RECT = { x: 700, y: 0, width: 700, height: 900 };

describe('BrowserManager', () => {
  it('opens tabs in the project partition, not attached until a panel exists', () => {
    const { bm, views, hosts } = setup();
    bm.openTab('p1');
    expect(views[0]!.partition).toBe('persist:project-p1');
    expect(views[0]!.loaded).toEqual(['about:blank']);
    expect(hosts.w1!.children.size).toBe(0);
    expect(bm.list('p1')).toEqual([expect.objectContaining({ id: 't1', projectId: 'p1', active: true })]);
  });

  it('setPanel attaches the active tab clamped below the top bar; null detaches', () => {
    const { bm, views, hosts } = setup();
    bm.openTab('p1');
    bm.setPanel('w1', 'p1', RECT);
    expect(hosts.w1!.children.has(views[0]!)).toBe(true);
    expect(views[0]!.bounds).toEqual({ x: 700, y: 52, width: 700, height: 848 });
    bm.setPanel('w1', 'p1', null);
    expect(hosts.w1!.children.size).toBe(0);
  });

  it('only one project browser is attached per window', () => {
    const { bm, views, hosts } = setup();
    bm.openTab('p1');
    bm.openTab('p2');
    bm.setPanel('w1', 'p1', RECT);
    bm.setPanel('w1', 'p2', RECT);
    expect([...hosts.w1!.children]).toEqual([views[1]]);
  });

  it('switching tabs swaps the attached view', () => {
    const { bm, views, hosts } = setup();
    const t1 = bm.openTab('p1');
    bm.setPanel('w1', 'p1', RECT);
    bm.openTab('p1', 'example.com');
    expect([...hosts.w1!.children]).toEqual([views[1]]);
    expect(views[1]!.loaded).toEqual(['https://example.com']);
    bm.activate(t1);
    expect([...hosts.w1!.children]).toEqual([views[0]]);
  });

  it('re-clamps on window resize and detaches when the panel becomes empty', () => {
    const { bm, views, hosts } = setup();
    bm.openTab('p1');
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
    bm.openTab('p1');
    bm.setPanel('w1', 'p1', RECT);
    bm.onProjectMoved('p1');
    expect(hosts.w1!.children.size).toBe(0);
    bm.setPanel('w2', 'p1', RECT);
    expect(hosts.w2!.children.has(views[0]!)).toBe(true);
  });

  it('close destroys the view and activates the neighbour', () => {
    const { bm, views } = setup();
    const t1 = bm.openTab('p1');
    bm.openTab('p1');
    bm.activate(t1);
    bm.closeTab(t1);
    expect(views[0]!.destroyed).toBe(true);
    expect(bm.list('p1')).toEqual([expect.objectContaining({ id: 't2', active: true })]);
  });

  it('navigate normalises input and refuses unsafe schemes; popups open as tabs', () => {
    const { bm, views } = setup();
    const t1 = bm.openTab('p1');
    bm.navigate(t1, 'localhost:3000');
    bm.navigate(t1, 'javascript:alert(1)');
    expect(views[0]!.loaded).toEqual(['about:blank', 'http://localhost:3000']);
    views[0]!.cb.onOpenUrl('https://popup.dev');
    expect(bm.list('p1').map((t) => t.id)).toEqual(['t1', 't2']);
    expect(bm.projectOf('t2')).toBe('p1');
  });

  it('page popups to file:/javascript: never become tabs; smuggled schemes are refused', () => {
    const { bm, views } = setup();
    const t1 = bm.openTab('p1');
    views[0]!.cb.onOpenUrl('file:///etc/passwd');
    views[0]!.cb.onOpenUrl('java\tscript:alert(1)');
    expect(bm.list('p1').map((t) => t.id)).toEqual([t1]);
    bm.navigate(t1, 'java\nscript:alert(1)');
    bm.navigate(t1, 'java\tscript:alert(1)');
    expect(views[0]!.loaded).toEqual(['about:blank']);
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
