import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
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

/** Ticket 1818 (W-15): the page's own script, run against a tiny fake page. */
describe('pairing page script', () => {
  const run = (hash: string) => {
    const html = pairPage('N');
    const script = html.match(/<script nonce="N">([\s\S]*?)<\/script>/)![1]!;
    const state = { msg: '', btnDisabled: false, fetches: 0, submit: (() => undefined) as (e: { preventDefault(): void }) => void, resolveFetch: (() => undefined) as (r: unknown) => void };
    const code = { value: '' };
    const btn = { get disabled() { return state.btnDisabled; }, set disabled(v: boolean) { state.btnDisabled = v; } };
    const msg = { set textContent(v: string) { state.msg = v; }, get textContent() { return state.msg; } };
    const form = { addEventListener: (n: string, fn: typeof state.submit) => { if (n === 'submit') state.submit = fn; }, requestSubmit: () => state.submit({ preventDefault() {} }), querySelector: () => btn };
    const doc = { getElementById: (id: string) => ({ f: form, code, msg, name: { value: 'iPhone' } } as Record<string, unknown>)[id] };
    const fetchFn = () => { state.fetches += 1; return new Promise((res) => { state.resolveFetch = res; }); };
    const win = { addEventListener: () => undefined };
    new Function('document', 'location', 'history', 'fetch', 'window', script)(doc, { hash, pathname: '/', replace: () => undefined }, { replaceState: () => undefined }, fetchFn, win);
    return { state, code };
  };
  it('a malformed fragment says the code is wrong instead of throwing', () => {
    const { state } = run('#%E0%A4%A');
    expect(state.msg).toBe(PHONE_REMOTE.pairPage.wrong);
    expect(state.fetches).toBe(0);
  });
  it('a second tap while pairing is ignored and the button is disabled', () => {
    const { state, code } = run('');
    code.value = 'ABCD';
    state.submit({ preventDefault() {} });
    state.submit({ preventDefault() {} });
    expect(state.fetches).toBe(1);
    expect(state.btnDisabled).toBe(true);
  });
});
