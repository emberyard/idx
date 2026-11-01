import { describe, expect, it } from 'vitest';
import { presentedFrameAvailable } from './presented-frame';

describe('presented frame', () => {
  it('uses capturePage only when the owner window is on screen', () => {
    expect(presentedFrameAvailable(true)).toBe(true);
    expect(presentedFrameAvailable(false)).toBe(false);
  });
});
