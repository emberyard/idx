import { describe, expect, it } from 'vitest';
import { preload } from '../src/host/preload';
import { uiPlatform } from '../src/lib/format';
import { installCapturePreload } from './preloadStub';

describe('installCapturePreload', () => {
  it('reports darwin so the lab paints Mac shortcut glyphs', () => {
    installCapturePreload();
    expect(preload().platform).toBe('darwin');
    expect(uiPlatform()).toBe('darwin');
  });
});
