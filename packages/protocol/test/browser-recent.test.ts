import { describe, expect, it } from 'vitest';
import { BROWSER_LOAD, cleanRecent, isSignInPage, recentUrl, searchQueryOf } from '../src/config.js';

const G = 'https://www.google.com/search?q={query}';

describe('IDX-631 Browser Recent privacy', () => {
  it('sign-in and OAuth pages are recognised by address; local hosts never are', () => {
    expect(isSignInPage('https://id.atlassian.com/login?continue=x')).toBe(true);
    expect(isSignInPage('https://accounts.google.com/v3/signin/identifier?continue=x')).toBe(true);
    expect(isSignInPage('https://github.com/login/oauth/authorize?client_id=1')).toBe(true);
    expect(isSignInPage('https://app.example.com/anything?client_id=1&response_type=code')).toBe(true);
    expect(isSignInPage('https://example.com/device?user_code=ABCD')).toBe(true);
    expect(isSignInPage('https://example.com/docs')).toBe(false);
    expect(isSignInPage('http://localhost:3000/login')).toBe(false);
    expect(isSignInPage('not a url')).toBe(false);
  });

  it('recentUrl drops sign-in pages, query strings, fragments and credentials; a search keeps only its text', () => {
    expect(recentUrl('https://id.atlassian.com/login?continue=abc', G)).toBeNull();
    expect(recentUrl('https://docs.example.com/a/b?token=secret&utm_source=x#frag', G)).toBe('https://docs.example.com/a/b');
    expect(recentUrl('https://user:pw@example.com/x?y=1', G)).toBe('https://example.com/x');
    expect(recentUrl('https://www.google.com/search?q=hello+world&sca_esv=1&ei=2', G)).toBe('https://www.google.com/search?q=hello%20world');
    expect(recentUrl('https://www.google.com/search?sca_esv=1', G)).toBe('https://www.google.com/search');
    expect(recentUrl('file:///Users/me/a%20b.html?x=1#y', G)).toBe('file:///Users/me/a%20b.html');
    expect(recentUrl('javascript:alert(1)', G)).toBeNull();
    expect(recentUrl('about:blank', G)).toBeNull();
  });

  it('searchQueryOf reads the search text only for the template\'s own host and path', () => {
    expect(searchQueryOf('https://www.google.com/search?q=vite', G)).toBe('vite');
    expect(searchQueryOf('https://duckduckgo.com/?q=vite', 'https://duckduckgo.com/?q={query}')).toBe('vite');
    expect(searchQueryOf('https://www.google.com/maps?q=vite', G)).toBeNull();
    expect(searchQueryOf('https://example.com/search?q=vite', G)).toBeNull();
    expect(BROWSER_LOAD.start.recentSearch('vite')).toBe('Search: vite');
  });

  it('cleanRecent keeps the order, folds duplicates and drops what may not be kept', () => {
    expect(cleanRecent([
      'https://example.com/a?x=1', 'https://accounts.google.com/o/oauth2/v2/auth?client_id=1', 'https://example.com/a?x=2', 'http://localhost:5173/',
    ], G)).toEqual(['https://example.com/a', 'http://localhost:5173/']);
  });
});
