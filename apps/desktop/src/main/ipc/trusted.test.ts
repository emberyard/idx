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
});
