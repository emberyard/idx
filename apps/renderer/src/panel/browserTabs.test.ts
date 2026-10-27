import { describe, expect, it } from 'vitest';
import { fileNameOf, folderOf, matchesTab, tabDetail, tabLabel, tabsToClose } from './browserTabs';

const t = (id: string, url: string, title = '') => ({ id, url, title });

describe('ticket 657 browser tab helpers', () => {
  it('a file is shown relative to the project, else from ~, else in full; a site has no folder', () => {
    const u = 'file:///Users/me/proj/research/swap%20test/report.html';
    expect(fileNameOf(u)).toBe('report.html');
    expect(folderOf(u, '/Users/me/proj')).toBe('research/swap test/');
    expect(folderOf(u, '/Users/me/other', '/Users/me')).toBe('~/proj/research/swap test/');
    expect(folderOf(u, null)).toBe('/Users/me/proj/research/swap test/');
    expect(folderOf('file:///Users/me/proj/index.html', '/Users/me/proj/')).toBe('');
    expect(folderOf('https://a.dev/x', '/Users/me/proj')).toBeNull();
  });
  it('names: title, else the file name, else the site; details: folder + file, or host + path', () => {
    expect(tabLabel(t('a', 'file:///p/r/report.html', 'Swap test'), 'New tab')).toBe('Swap test');
    expect(tabLabel(t('a', 'file:///p/r/report.html'), 'New tab')).toBe('report.html');
    expect(tabLabel(t('a', 'http://localhost:5173/'), 'New tab')).toBe('localhost:5173');
    expect(tabLabel(t('a', ''), 'New tab')).toBe('New tab');
    expect(tabDetail(t('a', 'file:///p/r/report.html'), '/p')).toBe('r/report.html');
    expect(tabDetail(t('a', 'https://a.dev/docs'), '/p')).toBe('a.dev/docs');
  });
  it('close many: others, to the right, all (strip order); an unknown pivot closes nothing but "all"', () => {
    const tabs = [t('a', ''), t('b', ''), t('c', ''), t('d', '')];
    expect(tabsToClose(tabs, 'b', 'others').map((x) => x.id)).toEqual(['a', 'c', 'd']);
    expect(tabsToClose(tabs, 'b', 'right').map((x) => x.id)).toEqual(['c', 'd']);
    expect(tabsToClose(tabs, 'd', 'right')).toEqual([]);
    expect(tabsToClose(tabs, 'zz', 'others')).toEqual([]);
    expect(tabsToClose(tabs, 'zz', 'all')).toHaveLength(4);
  });
  it('search matches every word in the name or the short address (never the project folder)', () => {
    const x = t('a', 'file:///Users/jgpu/proj/gpu%20runs/ledger.html', 'Cost ledger');
    expect(matchesTab(x, 'gpu ledger', 'New tab', '/Users/jgpu/proj')).toBe(true);
    expect(matchesTab(x, 'cost runs', 'New tab', '/Users/jgpu/proj')).toBe(true);
    expect(matchesTab(x, 'swap', 'New tab', '/Users/jgpu/proj')).toBe(false);
    expect(matchesTab(x, 'jgpu', 'New tab', '/Users/jgpu/proj')).toBe(false); // the project's own folders match nothing
    expect(matchesTab(x, '  ', 'New tab')).toBe(true);
  });
});
