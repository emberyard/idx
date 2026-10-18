import { describe, expect, it } from 'vitest';
import { ACCOUNT_KINDS, GOOGLE_ROUTES, googleRoute } from '../src/config.js';

describe('IDX-285 Google routes', () => {
  it('Claude accounts have no Google route', () => {
    for (const k of ACCOUNT_KINDS.filter((x) => x.startsWith('claude-'))) expect(googleRoute(k)).toBeUndefined();
  });
  it('paid API keys and Vertex stay on Gemini CLI (Google: unaffected on 18 Jun 2026)', () => {
    expect(googleRoute('gemini-api-key')?.route).toBe('gemini-cli');
    expect(googleRoute('gemini-vertex')?.route).toBe('gemini-cli');
  });
  it('a Gemini Google sign-in is never promised: not confirmed until the person notes a licence', () => {
    const r = googleRoute('gemini-google');
    expect(r?.route).toBe('not-confirmed');
    expect(r?.why).toMatch(/18 Jun 2026/);
    expect(r?.why).toMatch(/Workspace/);
    expect(googleRoute('gemini-google', { codeAssistLicence: 'no' })?.route).toBe('not-confirmed');
    const noted = googleRoute('gemini-google', { codeAssistLicence: GOOGLE_ROUTES.licenceValue });
    expect(noted?.route).toBe('gemini-cli');
    expect(noted?.why).toMatch(/noted/); // says it is the person's note
  });
  it('Antigravity accounts say terminal only and no switching; your own Gemini setup depends on its sign-in', () => {
    expect(googleRoute('antigravity-google')).toMatchObject({ route: 'antigravity', label: 'Antigravity' });
    expect(googleRoute('antigravity-google')?.why).toMatch(/no automatic switching/);
    expect(googleRoute('gemini-default')?.route).toBe('not-confirmed');
  });
  it('the sources are cited with the date they were read', () => {
    expect(GOOGLE_ROUTES.sourceUrl).toMatch(/gemini-cli\/discussions\/28017/);
    expect(GOOGLE_ROUTES.checkedOn).toBe('19 Oct 2026');
  });
});
