import { describe, expect, it } from 'vitest';
import { hasBlockedScheme, isNavigableInPanel, isPageNavigationAllowed, isPageOpenableUrl, sanitizeAddressInput, isSafeExternalUrl, normalizeAddress, partitionFor, searchUrlFor } from './url';

const S = 'https://search.example/?q=';

describe('partitionFor', () => {
  it('uses persist:project-<id>', () => { expect(partitionFor('01J9ZK_abc-1')).toBe('persist:project-01J9ZK_abc-1'); });
  it('rejects ids that could escape the partition name', () => {
    expect(() => partitionFor('../x')).toThrow();
    expect(() => partitionFor('')).toThrow();
  });
});

describe('normalizeAddress', () => {
  it.each([
    ['https://a.dev/x', 'https://a.dev/x'],
    ['localhost:3000', 'http://localhost:3000'],
    ['127.0.0.1:5173/app', 'http://127.0.0.1:5173/app'],
    ['example.com', 'https://example.com'],
    ['docs.rs/serde', 'https://docs.rs/serde'],
    ['how to center a div', `${S}how%20to%20center%20a%20div`],
    ['  ', 'about:blank'],
    ['file:///tmp/a.html', 'file:///tmp/a.html'],
  ])('%s → %s', (input, out) => { expect(normalizeAddress(input, S)).toBe(out); });

  // ticket 524: a path is a file, never https://users/...
  const H = '/Users/me';
  it.each([
    ['/Users/rahulsoni/Library/Caches/rahul-reset/videx/research/coverage.html', 'file:///Users/rahulsoni/Library/Caches/rahul-reset/videx/research/coverage.html'],
    ['/Users/me/My Reports/q#1 final.html', 'file:///Users/me/My%20Reports/q%231%20final.html'],
    ['/tmp/a?b.html', 'file:///tmp/a%3Fb.html'],
    ['~/x.html', 'file:///Users/me/x.html'],
    ['~', 'file:///Users/me'],
    ['~/My Dir/a#b.html', 'file:///Users/me/My%20Dir/a%23b.html'],
    ['  /tmp/trim.html  ', 'file:///tmp/trim.html'],
    ['file:///tmp/a b.html', 'file:///tmp/a%20b.html'],
    ['file:///tmp/a%20b.html', 'file:///tmp/a%20b.html'],
    ['file:///tmp/a.html#top', 'file:///tmp/a.html#top'],
    ['file:/tmp/a.html', 'file:///tmp/a.html'],
    ['file://localhost/tmp/a.html', 'file:///tmp/a.html'],
    ['file://Users/me/x.html', 'file:///Users/me/x.html'],
    ['FILE:///tmp/A.html', 'file:///tmp/A.html'],
  ])('path %s → %s', (input, out) => { expect(normalizeAddress(input, S, H)).toBe(out); });

  it('ticket 524: no path shape is ever turned into a host', () => {
    for (const p of ['/Users/rahulsoni/x/coverage.html', '/a.b/c.d', '~/a.b']) expect(normalizeAddress(p, S, H)).toMatch(/^file:\/\/\//);
  });

  it('ticket 524: hosts, localhost and search text keep their behaviour; //host is not a path', () => {
    expect(normalizeAddress('example.com/a b', S)).toBe(`${S}example.com%2Fa%20b`);
    expect(normalizeAddress('localhost', S)).toBe('http://localhost');
    expect(normalizeAddress('[::1]:8080/x', S)).toBe('http://[::1]:8080/x');
    expect(normalizeAddress('how/to?', S)).toBe(`${S}how%2Fto%3F`);
    expect(normalizeAddress('//example.com/x', S)).not.toMatch(/^file:/);
  });

  it('ticket 524: other schemes stay as typed so the panel can say it cannot open them', () => {
    expect(normalizeAddress('smb://server/share', S)).toBe('smb://server/share');
    expect(normalizeAddress('mailto:a@b.com', S)).toBe('mailto:a@b.com');
    expect(isNavigableInPanel(normalizeAddress('smb://server/share', S))).toBe(false);
  });
});

describe('url safety', () => {
  it('external: only http(s) and mailto', () => {
    expect(['https://a.b', 'http://a.b', 'mailto:x@y.z'].every(isSafeExternalUrl)).toBe(true);
    expect(['javascript:alert(1)', 'file:///etc/passwd', 'not a url', 'smb://x'].some(isSafeExternalUrl)).toBe(false);
  });
  it('panel: http(s), file, about only', () => {
    expect(['https://a.b', 'file:///a.html', 'about:blank'].every(isNavigableInPanel)).toBe(true);
    expect(['javascript:void 0', 'data:text/html,hi', 'chrome://gpu'].some(isNavigableInPanel)).toBe(false);
  });
});

describe('hasBlockedScheme', () => {
  it('flags script/data/internal schemes, not hosts with ports', () => {
    expect(['javascript:alert(1)', ' data:text/html,x', 'chrome://gpu', 'view-source:https://a.b'].every(hasBlockedScheme)).toBe(true);
    expect(['localhost:3000', 'example.com:8080', 'https://a.b', 'how to x'].some(hasBlockedScheme)).toBe(false);
  });
});

describe('control-character and case smuggling', () => {
  it('sanitises like the URL parser', () => {
    expect(sanitizeAddressInput(' java\tscript:alert(1) ')).toBe('javascript:alert(1)');
    expect(sanitizeAddressInput('JAVA\nSCRIPT:x')).toBe('javascript:x');
    expect(sanitizeAddressInput('HTTPS://Example.com/A')).toBe('https://Example.com/A');
  });
  it.each(['java\tscript:alert(1)', 'java\nscript:alert(1)', 'java\rscript:x', 'JaVaScRiPt:x', '\u0000javascript:x', 'DATA:text/html,x'])(
    'refuses %j instead of searching it', (input) => {
      expect(hasBlockedScheme(input)).toBe(true);
    },
  );
});

describe('page-initiated opens and navigations', () => {
  it('popups: http(s) only', () => {
    expect(['https://a.b', 'http://localhost:3000/x'].every(isPageOpenableUrl)).toBe(true);
    expect(['file:///etc/passwd', 'FILE:///x', 'about:blank', 'javascript:x', 'java\tscript:x', 'data:text/html,x'].some(isPageOpenableUrl)).toBe(false);
  });
  it('navigation: a remote page can never move to file:', () => {
    expect(isPageNavigationAllowed('https://evil.dev/', 'file:///etc/passwd')).toBe(false);
    expect(isPageNavigationAllowed('https://a.dev/', 'https://b.dev/')).toBe(true);
    expect(isPageNavigationAllowed('file:///tmp/a.html', 'file:///tmp/b.html')).toBe(true);
    expect(isPageNavigationAllowed('https://a.dev/', 'javascript:alert(1)')).toBe(false);
  });
});

// IDX-527 (Rahul, 24 Oct): Chrome's omnibox is the reference. URL-like input navigates, anything else searches on the configured engine.
describe('omnibox decision table (Google by default)', () => {
  const G = 'https://www.google.com/search?q={query}';
  const q = (t: string) => `https://www.google.com/search?q=${encodeURIComponent(t)}`;
  it.each([
    ['https://a.dev/x?y=1', 'https://a.dev/x?y=1'],
    ['example.com', 'https://example.com'],
    ['docs.rs/serde', 'https://docs.rs/serde'],
    ['localhost:3000', 'http://localhost:3000'],
    ['localhost', 'http://localhost'],
    ['192.168.1.5:8080/app', 'http://192.168.1.5:8080/app'],
    ['münchen.de', 'https://münchen.de'],
    ['abc xyz', q('abc xyz')],
    ['foo', q('foo')],
    ['how to center a div?', q('how to center a div?')],
    ['example.com is down', q('example.com is down')],
    ['日本語 テスト', q('日本語 テスト')],
    ['/Users/me/a.html', 'file:///Users/me/a.html'],
    ['~/a b.html', 'file:///Users/me/a%20b.html'],
    ['mailto:a@b.dev', 'mailto:a@b.dev'],
    ['  spaced.dev  ', 'https://spaced.dev'],
  ])('%s', (input, out) => { expect(normalizeAddress(input, G, '/Users/me')).toBe(out); });
  it.each(['javascript:alert(1)', ' JavaScript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,<b>x</b>', 'vbscript:x', 'blob:abc', 'view-source:http://a.dev'])(
    'blocked scheme %j is refused and never turned into a search', (input) => { expect(hasBlockedScheme(input)).toBe(true); });
  it('a very long query is cut to the cap so it still fits the address limit', () => {
    const out = normalizeAddress('word '.repeat(5000), G);
    expect(out.startsWith('https://www.google.com/search?q=')).toBe(true);
    expect(decodeURIComponent(out.split('q=')[1]!).length).toBe(2000);
  });
  it('a template without {query} is a prefix; another engine is honoured', () => {
    expect(normalizeAddress('a b', 'https://duckduckgo.com/?q=')).toBe('https://duckduckgo.com/?q=a%20b');
    expect(searchUrlFor('https://e.example/s?term={query}&x=1', 'a&b')).toBe('https://e.example/s?term=a%26b&x=1');
  });
});
