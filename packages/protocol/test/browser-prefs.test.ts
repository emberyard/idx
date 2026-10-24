import { describe, expect, it } from 'vitest';
import { BROWSER_PREFS, resolveSearchTemplate, resolveStartUrl } from '../src/config.js';

describe('IDX-527 browser prefs', () => {
  it('defaults are Google and carry no personal data', () => {
    expect(BROWSER_PREFS.defaultSearch).toBe('https://www.google.com/search?q={query}');
    expect(BROWSER_PREFS.defaultStart).toBe('https://www.google.com');
  });
  it('search: null, blank, junk and non-http fall back to the default; a valid engine is kept', () => {
    for (const bad of [null, undefined, '', '  ', 'ftp://x/?q={query}', 'javascript:alert(1)', 'https://a b/?q=', `https://x.dev/${'a'.repeat(2100)}`]) expect(resolveSearchTemplate(bad)).toBe(BROWSER_PREFS.defaultSearch);
    expect(resolveSearchTemplate(' https://duckduckgo.com/?q={query} ')).toBe('https://duckduckgo.com/?q={query}');
  });
  it('start: null = default, empty = IDX start page, valid http(s) kept, junk = default', () => {
    expect(resolveStartUrl(null)).toBe('https://www.google.com');
    expect(resolveStartUrl('')).toBe('');
    expect(resolveStartUrl('https://news.example')).toBe('https://news.example');
    expect(resolveStartUrl('javascript:alert(1)')).toBe('https://www.google.com');
  });
});
