import { describe, expect, it } from 'vitest';
import { hasBlockedScheme, isNavigableInPanel, isSafeExternalUrl, normalizeAddress, partitionFor } from './url';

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
