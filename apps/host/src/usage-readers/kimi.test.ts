import { describe, expect, it } from 'vitest';
import { USAGE_READERS } from '@idx/protocol/config';
import { parseKimiBalance, parseKimiConfig, parseKimiUsages, read, refuseHost } from './kimi.js';

/** IDX-1267: Kimi Code usage reader. Shapes from the kimi 0.20.1 CLI's own usage parser and platform.kimi.ai/docs/api/balance; no network. */
const NOW = Date.UTC(2026, 10, 21, 0, 0, 0);
const C = USAGE_READERS.kimi;
const API_CONFIG = `default_model = "moonshot-ai/kimi-k2.7-code"\n\n[providers.moonshot-ai]\ntype = "kimi"\napi_key = "sk-test"\nbase_url = "https://api.moonshot.ai/v1"\n\n[models."moonshot-ai/kimi-k2.7-code"]\nprovider = "moonshot-ai"\n\n[[hooks]]\nevent = "x"\n`;
const SUB_CONFIG = `default_model = "kimi-code/k2"\n\n[models."kimi-code/k2"]\nprovider = "managed:kimi-code"\n`;
const creds = (expiresInS: number) => JSON.stringify({ access_token: 'tok', refresh_token: 'r', expires_at: Math.floor(NOW / 1000) + expiresInS, token_type: 'Bearer' });
const files = (map: Record<string, string>) => (p: string): string => {
  const hit = Object.entries(map).find(([k]) => p.endsWith(k));
  if (!hit) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  return hit[1];
};

describe('kimi usage reader', () => {
  it('parses the subscription answer: weekly from `usage`, the 5-hour bucket nearest 300 minutes from `limits[]`; strings and remaining work', () => {
    const r = parseKimiUsages({
      usage: { name: 'Weekly limit', used: '30', limit: '100', resetTime: '2026-11-24T00:00:00Z' },
      limits: [
        { detail: { remaining: 40, limit: 50, resetAt: '2026-11-21T03:00:00Z' }, window: { duration: 300, timeUnit: 'TIME_UNIT_MINUTE' } },
        { detail: { used: 1, limit: 10 }, window: { duration: 1, timeUnit: 'TIME_UNIT_DAY' } },
      ],
    }, NOW);
    expect(r).toEqual({ windows: [
      { name: C.weeklyName, id: 'seven_day', usedPct: 30, resetsAt: Date.parse('2026-11-24T00:00:00Z') },
      { name: C.sessionName, id: 'five_hour', usedPct: 20, resetsAt: Date.parse('2026-11-21T03:00:00Z') },
    ], source: C.source, measuredAt: NOW, quality: 'measured' });
  });
  it('an answer with no usable bucket is a shape error, never 0 %', () => {
    expect(parseKimiUsages({ usage: { limit: 0, used: 0 } }, NOW)).toEqual({ error: 'shape' });
    expect(parseKimiUsages('x', NOW)).toEqual({ error: 'shape' });
  });
  it('parses the platform balance answer as credits left', () => {
    expect(parseKimiBalance({ code: 0, data: { available_balance: 49.58894, voucher_balance: 46.58893, cash_balance: 3.00001 }, status: true }, NOW, 'USD'))
      .toMatchObject({ windows: [{ id: 'api_key_credits', left: 49.59, name: C.balanceName('USD') }], quality: 'measured' });
    expect(parseKimiBalance({ data: {} }, NOW, 'USD')).toEqual({ error: 'shape' });
  });
  it('reads config.toml tables (quoted names, managed provider) and ignores the rest', () => {
    const c = parseKimiConfig(API_CONFIG);
    expect(c.defaultModel).toBe('moonshot-ai/kimi-k2.7-code');
    expect(c.providers['moonshot-ai']).toMatchObject({ type: 'kimi', base_url: 'https://api.moonshot.ai/v1' });
    expect(c.models['moonshot-ai/kimi-k2.7-code']).toEqual({ provider: 'moonshot-ai' });
  });
  it('API-key setup: one read-only GET of the balance with the key; a refused key says so', async () => {
    const calls: string[] = [];
    const ok = await read({ now: NOW, home: '/h', readFile: files({ 'config.toml': API_CONFIG }), http: async (url, token) => { calls.push(`${url} ${token === 'sk-test'}`); return { status: 200, body: { code: 0, data: { available_balance: 5 } } }; } });
    expect(calls).toEqual(['https://api.moonshot.ai/v1/users/me/balance true']);
    expect(Array.isArray(ok) && ok[0]!.windows[0]).toMatchObject({ id: 'api_key_credits', left: 5 });
    expect(await read({ now: NOW, home: '/h', readFile: files({ 'config.toml': API_CONFIG }), http: async () => ({ status: 401, body: {} }) })).toEqual({ error: C.unauthorized });
    const other = API_CONFIG.replace('https://api.moonshot.ai/v1', 'https://example.com/v1');
    expect(await read({ now: NOW, home: '/h', readFile: files({ 'config.toml': other }), http: async () => { throw new Error('must not call'); } })).toEqual({ error: C.untrustedHost('example.com') });
  });
  it('finding 22: the token goes only to the vendor hosts; any other base_url is refused with a plain message and no request', async () => {
    const never = async () => { throw new Error('must not call'); };
    const sub = (base: string) => `default_model = "kimi-code/k2"\n\n[providers."managed:kimi-code"]\ntype = "kimi"\nbase_url = "${base}"\n\n[models."kimi-code/k2"]\nprovider = "managed:kimi-code"\n`;
    for (const [base, host] of [['https://evil.example/coding/v1', 'evil.example'], ['https://api.kimi.com.evil.example/coding/v1', 'api.kimi.com.evil.example'], ['http://api.kimi.com/coding/v1', 'api.kimi.com'], ['https://api.kimi.com:8443/coding/v1', 'api.kimi.com'], ['https://x@api.kimi.com/coding/v1', 'api.kimi.com']] as const) {
      expect(await read({ now: NOW, home: '/h', readFile: files({ 'config.toml': sub(base), 'kimi-code.json': creds(600) }), http: never })).toEqual({ error: C.untrustedHost(host) });
    }
    const calls: string[] = [];
    await read({ now: NOW, home: '/h', readFile: files({ 'config.toml': sub('https://API.kimi.com/coding/v1/'), 'kimi-code.json': creds(600) }), http: async (url) => { calls.push(url); return { status: 200, body: { usage: { used: 1, limit: 2 } } }; } });
    expect(calls).toEqual(['https://API.kimi.com/coding/v1/usages']);
    expect(refuseHost('https://api.moonshot.cn/v1', C.hosts.apiKey)).toBeNull();
    expect(refuseHost('https://api.moonshot.ai/v1', C.hosts.managed)).toBe(C.untrustedHost('api.moonshot.ai'));
    expect(C.untrustedHost('evil.example')).toMatch(/not a Kimi server/);
  });
  it('subscription setup: GET /usages with the saved token; an expired token is never refreshed (it says run kimi), none = signed out', async () => {
    const calls: string[] = [];
    const ok = await read({ now: NOW, home: '/h', readFile: files({ 'config.toml': SUB_CONFIG, 'kimi-code.json': creds(600) }), http: async (url) => { calls.push(url); return { status: 200, body: { usage: { used: 5, limit: 10 } } }; } });
    expect(calls).toEqual(['https://api.kimi.com/coding/v1/usages']);
    expect(Array.isArray(ok) && ok[0]!.windows).toEqual([{ name: C.weeklyName, id: 'seven_day', usedPct: 50 }]);
    const never = async () => { throw new Error('must not call'); };
    expect(await read({ now: NOW, home: '/h', readFile: files({ 'config.toml': SUB_CONFIG, 'kimi-code.json': creds(-60) }), http: never })).toEqual({ error: C.expired });
    expect(await read({ now: NOW, home: '/h', readFile: files({ 'config.toml': SUB_CONFIG }), http: never })).toEqual({ error: C.signedOut });
    expect(await read({ now: NOW, home: '/h', readFile: files({ 'kimi-code.json': creds(600) }), http: async () => ({ status: 401, body: {} }) })).toEqual({ error: C.expired });
  });
});
