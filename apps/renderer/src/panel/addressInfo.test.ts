import { describe, expect, it } from 'vitest';
import { addressTag, isWebUrl, pathOfFileUrl, subjectOf } from './addressInfo';

describe('addressTag (ticket 524)', () => {
  it.each([
    ['file:///Users/me/a.html', 'file'],
    ['https://example.com/x', 'secure'],
    ['http://example.com/x', 'insecure'],
    ['http://localhost:3000/', 'local'],
    ['http://127.0.0.1:5173/', 'local'],
    ['http://[::1]:8080/', 'local'],
    ['https://app.localhost/', 'local'],
    ['https://localhost:8443/', 'local'],
    ['about:blank', null],
    ['', null],
    ['not a url', null],
  ])('%s → %s', (url, tag) => { expect(addressTag(url)).toBe(tag); });
  it('a certificate failure is never labelled secure', () => { expect(addressTag('https://expired.example/', 'cert')).toBe('insecure'); });
});

describe('file URL helpers (ticket 524)', () => {
  it('decodes the path, including spaces and #', () => {
    expect(pathOfFileUrl('file:///Users/me/My%20Reports/q%231.html')).toBe('/Users/me/My Reports/q#1.html');
    expect(pathOfFileUrl('https://x.dev/a')).toBeNull();
  });
  it('only http(s) goes to the default browser', () => {
    expect(isWebUrl('https://a.dev')).toBe(true);
    expect(isWebUrl('file:///a')).toBe(false);
  });
  it('names the file for a missing file and the host for a network failure', () => {
    expect(subjectOf('file:///Users/me/gone%20x.html', 'notFound')).toBe('“gone x.html”');
    expect(subjectOf('https://nope.invalid:8443/p', 'dns')).toBe('nope.invalid:8443');
    expect(subjectOf('smb://server/share', 'unsupported')).toBe('“smb:”');
    expect(subjectOf('javascript:alert(1)', 'blocked')).toBe('javascript:alert(1)');
  });
});
