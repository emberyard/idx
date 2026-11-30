import { describe, expect, it } from 'vitest';
import type { BrowserReport } from '../host/preload';
import { addressKey, changedOnDisk, groupReports, isReportTab, isReportUrl, reportFolder, reportName, tabForUrl } from './reportsModel';

const rep = (path: string, title: string, mtime: number, gone = false): BrowserReport => ({ path, url: `file://${encodeURI(path)}`, title, mtime, gone });

describe('reportsModel (ticket 658)', () => {
  it('a report is a local .html / .htm file; everything else is a site', () => {
    expect(isReportUrl('file:///Users/me/p/research/a.html')).toBe(true);
    expect(isReportUrl('file:///Users/me/p/a.HTM#x')).toBe(true);
    expect(isReportUrl('file:///Users/me/p/a.pdf')).toBe(false);
    expect(isReportUrl('http://localhost:5173/index.html')).toBe(false);
    expect(isReportTab({ url: '', error: { url: 'file:///x/gone.html' } })).toBe(true);
    expect(isReportTab({ url: '' })).toBe(false);
  });

  it('tabForUrl: the same file (fragment ignored, encoding normalised) is the same tab', () => {
    const tabs = [{ id: 'a', url: 'http://localhost:3000/' }, { id: 'b', url: 'file:///r/Swap%20test.html#top' }];
    expect(tabForUrl(tabs, 'file:///r/Swap test.html')?.id).toBe('b');
    expect(tabForUrl(tabs, 'file:///r/other.html')).toBeNull();
    expect(addressKey('not a url')).toBe('not a url');
  });

  it('names come from the title, else the file name; folders are project-relative, else ~', () => {
    expect(reportName(rep('/p/r/a.html', 'Swap test', 1))).toBe('Swap test');
    expect(reportName(rep('/p/r/a.html', '', 1))).toBe('a.html');
    expect(reportFolder('/Users/me/p/research/swap/a.html', '/Users/me/p')).toBe('research/swap');
    expect(reportFolder('/Users/me/p/a.html', '/Users/me/p/')).toBe('');
    expect(reportFolder('/Users/me/Library/Caches/x/a.html', '/Users/me/p')).toBe('~/Library/Caches/x');
    expect(reportFolder('/tmp/a.html', null)).toBe('/tmp');
  });

  it('changed on disk = open in a tab, and the file changed after that tab loaded it', () => {
    expect(changedOnDisk({ mtime: 10_000, gone: false }, { loadedAt: 5_000 })).toBe(true);
    expect(changedOnDisk({ mtime: 5_100, gone: false }, { loadedAt: 5_000 })).toBe(false); // within the slack
    expect(changedOnDisk({ mtime: 10_000, gone: false }, null)).toBe(false);
    expect(changedOnDisk({ mtime: 10_000, gone: false }, { loadedAt: null })).toBe(false);
    expect(changedOnDisk({ mtime: 10_000, gone: true }, { loadedAt: 5_000 })).toBe(false);
  });

  it('groups by folder, newest change first (group with the newest report first), gone last, searchable by name or path', () => {
    const list = [
      rep('/p/research/five.html', 'Five cuts', 300),
      rep('/p/research/swap/report.html', 'Swap test', 900),
      rep('/p/research/bench.html', 'L40S bench', 600),
      rep('/p/research/old.html', 'Old', 950, true),
    ];
    const g = groupReports(list, '', '/p');
    expect(g.map((x) => x.folder)).toEqual(['research/swap', 'research']);
    expect(g[1]!.reports.map((r) => r.title)).toEqual(['L40S bench', 'Five cuts', 'Old']);
    expect(groupReports(list, 'BENCH', '/p').flatMap((x) => x.reports.map((r) => r.title))).toEqual(['L40S bench']);
    expect(groupReports(list, 'swap report', '/p').flatMap((x) => x.reports.map((r) => r.title))).toEqual(['Swap test']);
    expect(groupReports(list, 'nothing', '/p')).toEqual([]);
  });
});

describe('IDX-1331: who keeps the page in front between the Browser and Reports tabs', () => {
  it('a page asked for just now is remembered for a moment, per project', async () => {
    const { notePageAsked, pageJustAsked, resetFrontMemoryForTests } = await import('./reportsModel');
    resetFrontMemoryForTests();
    expect(pageJustAsked('p1', 1000)).toBe(false);
    notePageAsked('p1', 1000);
    expect(pageJustAsked('p1', 2000)).toBe(true);
    expect(pageJustAsked('p2', 2000)).toBe(false);
    expect(pageJustAsked('p1', 1000 + 2501)).toBe(false);
  });
  it('a tab taken down and put straight back carries on from what it had seen; later it starts fresh', async () => {
    const { keepSeenFront, takeSeenFront, resetFrontMemoryForTests } = await import('./reportsModel');
    resetFrontMemoryForTests();
    const seen = { kind: 'reports' as const, key: 't1|file:///a.html', ids: new Set(['t1']) };
    keepSeenFront('p1', seen, 1000);
    expect(takeSeenFront('p1', 'sites', 1100)).toBeNull();
    expect(takeSeenFront('p1', 'reports', 1100)).toBe(seen);
    expect(takeSeenFront('p1', 'reports', 1100)).toBeNull(); // taken once
    keepSeenFront('p1', seen, 1000);
    expect(takeSeenFront('p1', 'reports', 1000 + 801)).toBeNull();
  });
});
