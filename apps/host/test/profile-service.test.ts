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
    expect(profiles.listPublic().find((p) => p.id === 'gemini')?.env).toEqual({ GEMINI_API_KEY: '••••', REGION: 'x' });
  });

  it('parses env JSON and 404s unknown ids', () => {
    env = makeTestEnv();
    env.deps.db.prepare("INSERT INTO profiles (id, label, provider, env) VALUES ('bedrock', 'Bedrock', 'claude', ?)").run(JSON.stringify({ CLAUDE_CODE_USE_BEDROCK: '1' }));
    const profiles = new ProfileService(env.deps);
    expect(profiles.get('bedrock').env).toEqual({ CLAUDE_CODE_USE_BEDROCK: '1' });
    expect(() => profiles.get('nope')).toThrow(expect.objectContaining({ code: RpcErrorCode.NotFound }));
  });
});
