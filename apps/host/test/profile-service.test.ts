import { afterEach, describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env.cleanup());

describe('ProfileService', () => {
  it('seeds exactly personal (Claude) and gemini, both with an empty env and no model', () => {
    env = makeTestEnv();
    const profiles = new ProfileService(env.deps);
    expect(profiles.list()).toEqual([
      { id: 'gemini', label: 'Gemini', provider: 'gemini', env: {} },
      { id: 'personal', label: 'Personal', provider: 'claude', env: {} },
    ]);
  });

  it('carries an optional model alias and redacts secret env values for the wire', () => {
    env = makeTestEnv();
    env.deps.db.prepare("UPDATE profiles SET env = ?, model = 'user-alias' WHERE id = 'gemini'").run(JSON.stringify({ GEMINI_API_KEY: 'sk-1', REGION: 'x' }));
    const profiles = new ProfileService(env.deps);
    expect(profiles.get('gemini')).toMatchObject({ model: 'user-alias', env: { GEMINI_API_KEY: 'sk-1' } });
    expect(profiles.listPublic().find((p) => p.id === 'gemini')?.env).toEqual({ GEMINI_API_KEY: '••••', REGION: '••••' });
  });

  it('masks every env value, whatever the key is called (verifier leak list)', () => {
    env = makeTestEnv();
    const leaked = {
      DB_PASS: 'hunter2-very-secret',
      DATABASE_URL: 'postgres://admin:s3cret@db.example:5432/app',
      GITHUB_PAT: 'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      HTTP_PROXY_AUTH: 'user:passw0rd',
      GOOGLE_APPLICATION_CREDENTIALS_JSON: '{"type":"service_account","private_key":"-----BEGIN"}',
    };
    env.deps.db.prepare("UPDATE profiles SET env = ? WHERE id = 'personal'").run(JSON.stringify(leaked));
    const pub = new ProfileService(env.deps).listPublic().find((p) => p.id === 'personal');
    expect(Object.keys(pub?.env ?? {}).sort()).toEqual(Object.keys(leaked).sort());
    for (const [k, v] of Object.entries(leaked)) {
      expect(pub?.env[k]).toBe(`••••${v.slice(-2)}`);
      expect(JSON.stringify(pub)).not.toContain(v.slice(0, -2));
    }
  });

  it('parses env JSON and 404s unknown ids', () => {
    env = makeTestEnv();
    env.deps.db.prepare("INSERT INTO profiles (id, label, provider, env) VALUES ('bedrock', 'Bedrock', 'claude', ?)").run(JSON.stringify({ CLAUDE_CODE_USE_BEDROCK: '1' }));
    const profiles = new ProfileService(env.deps);
    expect(profiles.get('bedrock').env).toEqual({ CLAUDE_CODE_USE_BEDROCK: '1' });
    expect(() => profiles.get('nope')).toThrow(expect.objectContaining({ code: RpcErrorCode.NotFound }));
  });
});

describe('ProfileService.setEnv (IDX-30: Gemini API key from Settings ▸ Profiles)', () => {
  it('sets and clears one env var; the wire copy stays masked', () => {
    env = makeTestEnv();
    const profiles = new ProfileService(env.deps);
    const pub = profiles.setEnv('gemini', 'GEMINI_API_KEY', 'AIza-test-key-123456');
    expect(pub.env).toEqual({ GEMINI_API_KEY: '••••56' });
    expect(profiles.get('gemini').env).toEqual({ GEMINI_API_KEY: 'AIza-test-key-123456' });
    expect(profiles.setEnv('gemini', 'GEMINI_API_KEY', null).env).toEqual({});
    expect(profiles.get('gemini').env).toEqual({});
  });
  it('unknown profile is NotFound', () => {
    env = makeTestEnv();
    expect(() => new ProfileService(env.deps).setEnv('nope', 'X', 'y')).toThrow(expect.objectContaining({ code: RpcErrorCode.NotFound }));
  });
});
