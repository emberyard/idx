import { afterEach, describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env.cleanup());

describe('ProfileService', () => {
  it('lists the seeded personal profile with an empty env', () => {
    env = makeTestEnv();
    const profiles = new ProfileService(env.deps);
    expect(profiles.list()).toEqual([{ id: 'personal', label: 'Personal', provider: 'claude', env: {} }]);
  });

  it('parses env JSON and 404s unknown ids', () => {
    env = makeTestEnv();
    env.deps.db.prepare("INSERT INTO profiles (id, label, provider, env) VALUES ('bedrock', 'Bedrock', 'claude', ?)").run(JSON.stringify({ CLAUDE_CODE_USE_BEDROCK: '1' }));
    const profiles = new ProfileService(env.deps);
    expect(profiles.get('bedrock').env).toEqual({ CLAUDE_CODE_USE_BEDROCK: '1' });
    expect(() => profiles.get('nope')).toThrow(expect.objectContaining({ code: RpcErrorCode.NotFound }));
  });
});
