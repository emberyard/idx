import { describe, expect, it } from 'vitest';
import { isTrustedRendererUrl } from './trusted';

describe('isTrustedRendererUrl', () => {
  it('dev: same origin as the renderer dev server', () => {
    const e = { kind: 'url', url: 'http://localhost:5173' } as const;
    expect(isTrustedRendererUrl('http://localhost:5173/', e)).toBe(true);
    expect(isTrustedRendererUrl('http://localhost:5173/#/x', e)).toBe(true);
    expect(isTrustedRendererUrl('http://localhost:5174/', e)).toBe(false);
    expect(isTrustedRendererUrl('https://evil.dev/', e)).toBe(false);
  });
  it('packaged: exactly the renderer index.html file', () => {
    const e = { kind: 'file', path: '/App/Resources/renderer/index.html' } as const;
    expect(isTrustedRendererUrl('file:///App/Resources/renderer/index.html', e)).toBe(true);
    expect(isTrustedRendererUrl('file:///App/Resources/renderer/index.html#/s', e)).toBe(true);
    expect(isTrustedRendererUrl('file:///tmp/evil.html', e)).toBe(false);
    expect(isTrustedRendererUrl('', e)).toBe(false);
  });
  it('IDX-1336 packaged: exactly idx-app://app/index.html; another page on the scheme, a file:// copy or a null-origin URL is not', () => {
    const e = { kind: 'scheme', url: 'idx-app://app/index.html', root: '/App/Resources/renderer' } as const;
    expect(isTrustedRendererUrl('idx-app://app/index.html', e)).toBe(true);
    expect(isTrustedRendererUrl('idx-app://app/index.html#/s?x', e)).toBe(true);
    for (const u of ['idx-app://app/origin-migrate.html', 'idx-app://evil/index.html', 'file:///App/Resources/renderer/index.html', 'data:text/html,x', 'idx-page://tok/index.html', '']) {
      expect(isTrustedRendererUrl(u, e), u).toBe(false);
    }
  });
  it('IDX-390: a file or folder dropped on a missed target loads as file:// and is never trusted (will-navigate blocks it)', () => {
    const packaged = { kind: 'file', path: '/App/Resources/renderer/index.html' } as const;
    const dev = { kind: 'url', url: 'http://localhost:5173' } as const;
    const scheme = { kind: 'scheme', url: 'idx-app://app/index.html', root: '/App/Resources/renderer' } as const;
    for (const dropped of ['file:///Users/r/Desktop/shot.png', 'file:///Users/r/code/site/', 'file:///Users/r/My%20Docs/a%20b.pdf']) {
      expect(isTrustedRendererUrl(dropped, packaged), dropped).toBe(false);
      expect(isTrustedRendererUrl(dropped, dev), dropped).toBe(false);
      expect(isTrustedRendererUrl(dropped, scheme), dropped).toBe(false);
    }
  });
});
