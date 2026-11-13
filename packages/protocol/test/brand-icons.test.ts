import { describe, expect, it } from 'vitest';
import { BRAND_COLOUR, brandColourMarkup, BRAND_ICON_IDS, BRAND_ICON_SIZES, BRAND_ICON_SIZE_TOKEN, BRAND_ICONS, brandIconForAccountKind, brandIconForAgent } from '../src/brand-icons.js';

describe('brand icons (ticket 813)', () => {
  it('names every CLI with its own mark, and Claude is not Cursor', () => {
    for (const id of ['claude', 'gemini', 'antigravity', 'grok', 'cursor', 'opencode'] as const) {
      expect(brandIconForAgent(id)).toBe(id);
      expect(BRAND_ICONS[id].paths[0]!.length).toBeGreaterThan(20);
    }
    expect(BRAND_ICONS.claude.paths[0]).not.toBe(BRAND_ICONS.cursor.paths[0]);
    expect(BRAND_ICONS.gemini.paths[0]).not.toBe(BRAND_ICONS.grok.paths[0]);
    expect(brandIconForAgent('shell')).toBeNull();
  });

  it('account kinds use the company, and the five generic marks are original', () => {
    expect(brandIconForAccountKind('claude-api-key')).toBe('claude');
    expect(brandIconForAccountKind('antigravity-google')).toBe('antigravity');
    expect(brandIconForAccountKind('gemini-default')).toBe('gemini');
    for (const id of ['api-key', 'subscription', 'mcp', 'terminal', 'browser'] as const) {
      expect(BRAND_ICONS[id].source).toBe('idx');
    }
  });

  it('sizes are the four tokens, every mark is local and mono, and no icon is a URL', () => {
    expect(BRAND_ICON_SIZES).toEqual([12, 14, 16, 20]);
    expect(BRAND_ICON_SIZE_TOKEN[12]).toBe('icon-status');
    expect(BRAND_ICON_SIZE_TOKEN[20]).toBe('icon-lg');
    expect(Object.keys(BRAND_ICONS).sort()).toEqual([...BRAND_ICON_IDS].sort());
    for (const icon of Object.values(BRAND_ICONS)) {
      expect(icon.mono).toBe(true);
      expect(icon.viewBox).toBe('0 0 24 24');
      expect(icon.paths.join('')).not.toMatch(/https?:/);
    }
  });

  it('ticket 837: each CLI has vendor colours, unaltered; art ids are unique per copy and nothing is fetched', () => {
    expect(Object.keys(BRAND_COLOUR).sort()).toEqual(['antigravity', 'claude', 'codex', 'cursor', 'dsh', 'gemini', 'grok', 'kimi', 'opencode']);
    expect(BRAND_COLOUR.claude).toEqual({ kind: 'flat', fill: '#D97757' });
    expect(BRAND_COLOUR.grok?.kind).toBe('ink');
    expect(BRAND_COLOUR.cursor?.kind).toBe('ink');
    expect(BRAND_COLOUR.kimi?.kind).toBe('ink');
    expect(BRAND_COLOUR.dsh).toEqual({ kind: 'flat', fill: '#4D6BFE' });
    for (const id of ['gemini', 'antigravity'] as const) {
      const c = BRAND_COLOUR[id];
      if (c?.kind !== 'art') throw new Error('art expected');
      expect(c.markup).toContain('{id}');
      expect(c.markup).not.toMatch(/https?:|<script|on\w+=/i);
      const a = brandColourMarkup(c.markup, ':r1:');
      expect(a).not.toContain('{id}');
      expect(a).not.toEqual(brandColourMarkup(c.markup, ':r2:'));
    }
  });
});
