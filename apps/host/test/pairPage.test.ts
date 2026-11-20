import { describe, expect, it } from 'vitest';
import { PAIR_PAGE_COLORS, pairPage } from '../src/phone/pair-page.js';

// The host does not depend on @idx/tokens; the test reads its source directly (a path, so the host's typecheck stays out of it).
const TOKENS = new URL('../../../packages/tokens/src/tokens.ts', import.meta.url).href;

/** IDX-1256: the pairing page wears the app's look; its inlined colours are the shared tokens, not a copy that drifts. */
describe('pairing page look', () => {
  it('uses exactly the shared colour roles in both themes', async () => {
    const { colors } = await import(TOKENS) as { colors: Record<'light' | 'dark', Record<string, string>> };
    for (const theme of ['light', 'dark'] as const) {
      for (const [role, value] of Object.entries(PAIR_PAGE_COLORS[theme])) expect([theme, role, value]).toEqual([theme, role, colors[theme][role]]);
    }
  });
  it('keeps the nonce on its one style and one script, and loads nothing else', () => {
    const html = pairPage('N0nce');
    expect(html.match(/<style nonce="N0nce">/g)).toHaveLength(1);
    expect(html.match(/<script nonce="N0nce">/g)).toHaveLength(1);
    expect(html).not.toMatch(/<link|<script src|@import|url\(/);
    expect(html).toContain('prefers-color-scheme:dark');
  });
});
