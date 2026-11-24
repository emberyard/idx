import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { BROWSER_REPORTS } from '@idx/protocol/config';
import type { BrowserTab } from '../../shared/bridge';
import { readReportsState, reportPathOf, ReportsStore, titleOf, writeReportsState } from './reports';

const tab = (url: string, error: string | null = null): BrowserTab => ({
  id: url, projectId: 'p1', url, title: '', isLoading: false, canGoBack: false, canGoForward: false, active: false, favicon: null, zoom: 1,
  device: null, throttle: 'none', devtools: null, errors: 0, warnings: 0, find: null, poppedWindowId: null,
  error: error ? { kind: 'notFound', url: error, code: -6, detail: '' } : null, loadedAt: null,
});

function fakeFs(files: Record<string, { mtime: number; html: string }>) {
  return {
    files,
    stat: vi.fn((p: string) => files[p]?.mtime ?? null),
    readHead: vi.fn((p: string, bytes: number) => (files[p] ? files[p].html.slice(0, bytes) : null)),
  };
}

describe('titleOf (ticket 658)', () => {
  it('reads the first <title>, decodes entities and collapses spaces', () => {
    expect(titleOf('<html><head><title>\n  Swap &amp; test &mdash; L40S &#38; &#x41; done </title></head>')).toBe('Swap & test — L40S & A done');
    expect(titleOf('<TITLE lang="en">A</TITLE><title>B</title>')).toBe('A');
    expect(titleOf('<h1>No title</h1>')).toBe('');
    expect(titleOf(`<title>${'x'.repeat(500)}</title>`)).toHaveLength(BROWSER_REPORTS.titleMaxChars);
  });
});

describe('reportPathOf (ticket 658)', () => {
  it('only local .html / .htm files are reports; query and fragment are ignored', () => {
    expect(reportPathOf('file:///Users/me/r/Swap%20test.html')).toBe('/Users/me/r/Swap test.html');
    expect(reportPathOf('file:///Users/me/r/a.HTM#top')).toBe('/Users/me/r/a.HTM');
    expect(reportPathOf('file:///Users/me/r/a.html?x=1')).toBe('/Users/me/r/a.html');
    expect(reportPathOf('file:///Users/me/r/notes.md')).toBeNull();
    expect(reportPathOf('http://localhost:3000/a.html')).toBeNull();
    expect(reportPathOf('not a url')).toBeNull();
  });
});

describe('ReportsStore (ticket 658)', () => {
  const make = (files: Record<string, { mtime: number; html: string }>, saved = {}) => {
    const fs = fakeFs(files);
    const emit = vi.fn();
    const persist = vi.fn();
    const store = new ReportsStore({ stat: fs.stat, readHead: fs.readHead, emit, persist, saved, now: () => 1_000 });
    return { fs, emit, persist, store };
  };

  it('a file tab joins the list once, with its <title> and change time; sites and other files never do', () => {
    const { store, emit, persist } = make({ '/r/a.html': { mtime: 500, html: '<title>Swap test</title>' } });
    store.noteTabs({ projectId: 'p1', tabs: [tab('file:///r/a.html'), tab('http://localhost:3000/'), tab('file:///r/notes.txt')] });
    expect(store.list('p1')).toEqual([{ path: '/r/a.html', url: 'file:///r/a.html', title: 'Swap test', mtime: 500, gone: false }]);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(persist).toHaveBeenCalledTimes(1);
    store.noteTabs({ projectId: 'p1', tabs: [tab('file:///r/a.html#section')] });
    expect(emit).toHaveBeenCalledTimes(1); // same file: nothing new
    expect(store.list('p2')).toEqual([]);
  });

  it('a tab that failed on a report still lists it (as gone when the file is missing)', () => {
    const { store } = make({});
    store.noteTabs({ projectId: 'p1', tabs: [tab('about:blank', 'file:///r/missing.html')] });
    expect(store.list('p1')).toEqual([{ path: '/r/missing.html', url: 'file:///r/missing.html', title: '', mtime: 0, gone: true }]);
  });

  it('poll: a file that changed gets its new time and title; an unchanged file is not re-read; a deleted one is gone', () => {
    const { store, fs, emit } = make({ '/r/a.html': { mtime: 500, html: '<title>One</title>' }, '/r/b.html': { mtime: 400, html: '<title>Two</title>' } });
    store.noteTabs({ projectId: 'p1', tabs: [tab('file:///r/a.html'), tab('file:///r/b.html')] });
    emit.mockClear();
    fs.readHead.mockClear();
    store.poll();
    expect(emit).not.toHaveBeenCalled();
    fs.files['/r/a.html'] = { mtime: 900, html: '<title>One, updated</title>' };
    delete fs.files['/r/b.html'];
    store.poll();
    expect(fs.readHead).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledTimes(1);
    const list = store.list('p1');
    expect(list.find((r) => r.path === '/r/a.html')).toMatchObject({ title: 'One, updated', mtime: 900, gone: false });
    expect(list.find((r) => r.path === '/r/b.html')).toMatchObject({ title: 'Two', gone: true });
  });

  it('remove takes it off the list (and saves); the cap drops the oldest change', () => {
    const files: Record<string, { mtime: number; html: string }> = {};
    for (let i = 0; i <= BROWSER_REPORTS.maxPerProject; i++) files[`/r/${i}.html`] = { mtime: 1_000 + i, html: '' };
    const { store, persist } = make(files);
    store.noteTabs({ projectId: 'p1', tabs: Object.keys(files).map((p) => tab(`file://${p}`)) });
    const list = store.list('p1');
    expect(list).toHaveLength(BROWSER_REPORTS.maxPerProject);
    expect(list.some((r) => r.path === '/r/0.html')).toBe(false);
    persist.mockClear();
    store.remove('p1', '/r/5.html');
    expect(store.list('p1').some((r) => r.path === '/r/5.html')).toBe(false);
    expect(persist).toHaveBeenCalledTimes(1);
    store.remove('p1', '/r/nope.html');
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('restores what was saved, and saves per project', () => {
    const saved = { p1: [{ path: '/r/a.html', title: 'Saved', mtime: 300, addedAt: 10 }] };
    const { store } = make({ '/r/a.html': { mtime: 300, html: '<title>Saved</title>' } }, saved);
    expect(store.list('p1')[0]).toMatchObject({ title: 'Saved', mtime: 300 });
    expect(store.snapshot()).toEqual(saved);
  });

  it('one project listener throwing does not skip the others or kill the poll', () => {
    const files: Record<string, { mtime: number; html: string }> = {
      '/r/a.html': { mtime: 500, html: '<title>One</title>' },
      '/r/b.html': { mtime: 400, html: '<title>Two</title>' },
    };
    const fs = fakeFs(files);
    let boom = false;
    const emit = vi.fn((projectId: string) => { if (boom && projectId === 'p1') throw new Error('listener'); });
    const store = new ReportsStore({ stat: fs.stat, readHead: fs.readHead, emit, persist: vi.fn(), now: () => 1_000 });
    store.noteTabs({ projectId: 'p1', tabs: [tab('file:///r/a.html')] });
    store.noteTabs({ projectId: 'p2', tabs: [tab('file:///r/b.html')] });
    files['/r/a.html'] = { mtime: 900, html: '<title>One</title>' };
    files['/r/b.html'] = { mtime: 800, html: '<title>Two</title>' };
    boom = true;
    expect(() => store.poll()).not.toThrow();
    expect(store.list('p1').find((r) => r.path === '/r/a.html')?.mtime).toBe(900);
    expect(store.list('p2').find((r) => r.path === '/r/b.html')?.mtime).toBe(800);
  });
});

describe('reports state file (ticket 658)', () => {
  it('round-trips; a bad or missing file restores nothing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-reports-'));
    const file = join(dir, 'browser-reports.json');
    const log = vi.fn();
    expect(readReportsState(file, log)).toEqual({});
    const state = { p1: [{ path: '/r/a.html', title: 'A', mtime: 1, addedAt: 2 }] };
    writeReportsState(file, state, log);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(state);
    expect(readReportsState(file, log)).toEqual(state);
    writeFileSync(file, '{"p1":[{"path":""}]}');
    expect(readReportsState(file, log)).toEqual({});
    writeFileSync(file, 'not json');
    expect(readReportsState(file, log)).toEqual({});
    expect(log).toHaveBeenCalledTimes(2);
  });
});
