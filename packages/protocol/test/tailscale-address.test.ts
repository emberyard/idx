import { describe, expect, it } from 'vitest';
import { isTailscaleIPv4 } from '../src/config.js';

describe('isTailscaleIPv4', () => {
  it('accepts a CGNAT address and an IPv4-mapped one', () => {
    expect(isTailscaleIPv4('100.64.0.1')).toBe(true);
    expect(isTailscaleIPv4('100.127.255.254')).toBe(true);
    expect(isTailscaleIPv4('::ffff:100.64.0.1')).toBe(true);
    expect(isTailscaleIPv4('::FFFF:100.64.0.1')).toBe(true);
  });
  it('rejects a short, oversized, leading-zero or non-address string', () => {
    expect(isTailscaleIPv4('100.64.1')).toBe(false);
    expect(isTailscaleIPv4('100.64.not')).toBe(false);
    expect(isTailscaleIPv4('100.64.256.1')).toBe(false);
    expect(isTailscaleIPv4('100.064.0.1')).toBe(false);
    expect(isTailscaleIPv4('100.63.0.1')).toBe(false);
    expect(isTailscaleIPv4('100.128.0.1')).toBe(false);
    expect(isTailscaleIPv4('fd7a:115c:a1e0::1')).toBe(false);
    expect(isTailscaleIPv4('100.64.0.1 ')).toBe(false);
  });
});
