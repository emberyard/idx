import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { SECRETS } from '@idx/protocol/config';
import { ProfileService } from '../src/profiles/profile-service.js';
import { SecretStore } from '../src/secrets/secret-store.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env.cleanup());

const rawEnv = (id: string): Record<string, unknown> =>
  JSON.parse((env.deps.db.prepare('SELECT env FROM profiles WHERE id = ?').get(id) as { env: string }).env) as Record<string, unknown>;

describe('ProfileService', () => {
  it('seeds every built-in tool, all with an empty env and no model', () => {
    env = makeTestEnv();
    const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps), { home: env.root, env: {} });
    expect(profiles.list()).toEqual([
      { id: 'antigravity', label: 'Antigravity', provider: 'gemini', env: {}, kind: 'antigravity-default', config: {}, metered: false, consentedProjects: [] },
      { id: 'codex', label: 'Codex', provider: 'codex', env: {}, kind: 'codex-default', config: {}, metered: false, consentedProjects: [] },
      { id: 'cursor', label: 'Cursor', provider: 'cursor', env: {}, kind: 'cursor-default', config: {}, metered: false, consentedProjects: [] },
      { id: 'dsh', label: 'DeepSeek Harness', provider: 'dsh', env: {}, kind: 'dsh-default', config: {}, metered: false, consentedProjects: [] },
      { id: 'gemini', label: 'Gemini', provider: 'gemini', env: {}, kind: 'gemini-default', config: {}, metered: false, consentedProjects: [] },
      { id: 'grok', label: 'Grok', provider: 'grok', env: {}, kind: 'grok-default', config: {}, metered: false, consentedProjects: [] },
      { id: 'kimi', label: 'Kimi', provider: 'kimi', env: {}, kind: 'kimi-default', config: {}, metered: false, consentedProjects: [] },
      { id: 'opencode', label: 'OpenCode', provider: 'opencode', env: {}, kind: 'opencode-default', config: {}, metered: false, consentedProjects: [] },
      { id: 'personal', label: 'Personal', provider: 'claude', env: {}, kind: 'claude-default', config: {}, metered: false, consentedProjects: [] },
    ]);
  });

  describe('IDX-1821: the built-in Gemini account is billed when the CLI signs in with a key or Vertex', () => {
    const homes: string[] = [];
    afterEach(() => { for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true }); });
    const metered = (settings: string | undefined, hostEnv: Record<string, string> = {}): boolean => {
      env = makeTestEnv();
      const home = mkdtempSync(join(tmpdir(), 'idx-gem-home-'));
      homes.push(home);
      if (settings !== undefined) { mkdirSync(join(home, '.gemini')); writeFileSync(join(home, '.gemini', 'settings.json'), settings); }
      const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps), { home, env: hostEnv });
      const fromList = profiles.list().find((p) => p.id === 'gemini')!.metered === true;
      expect(profiles.isMetered('gemini')).toBe(fromList);
      return fromList;
    };
    const auth = (t: string): string => JSON.stringify({ security: { auth: { selectedType: t } } });

    it('an API key or Vertex is billed per token; a Google sign-in is a plan', () => {
      expect(metered(auth('gemini-api-key'))).toBe(true);
      expect(metered(auth('vertex-ai'))).toBe(true);
      expect(metered(auth('oauth-personal'))).toBe(false);
    });
    it('anything unknown or unreadable is billed (worst case)', () => {
      expect(metered(auth('something-new'))).toBe(true);
      expect(metered('{ not json')).toBe(true);
    });
    it('no setting: a credential variable in the host env means billed, none means not', () => {
      expect(metered(undefined, { GEMINI_API_KEY: 'x' })).toBe(true);
      expect(metered('{}', { GOOGLE_GENAI_USE_VERTEXAI: 'true' })).toBe(true);
      expect(metered(undefined)).toBe(false);
      // a plain sign-in setting wins over a stray variable
      expect(metered(auth('oauth-personal'), { GEMINI_API_KEY: 'x' })).toBe(false);
    });
  });

  it('IDX-1447: the old Codex, Kimi and OpenCode switches keep the account listed, marked off', () => {
    env = makeTestEnv();
    const secrets = unlockedSecrets(env.deps);
    const profiles = new ProfileService(env.deps, secrets, { codexOffered: () => false, kimiEnabled: () => false, opencodeEnabled: () => false } as never);
    const pub = profiles.listPublic();
    for (const id of ['codex', 'kimi', 'opencode']) expect(pub.find((p) => p.id === id)).toMatchObject({ off: true, available: false });
    expect(pub.find((p) => p.id === 'personal')?.off).not.toBe(true);
    const on = new ProfileService(env.deps, secrets, { codexOffered: () => true, kimiEnabled: () => true, opencodeEnabled: () => true } as never);
    expect(on.listPublic().find((p) => p.id === 'kimi')?.off).not.toBe(true);
  });

  it('carries an optional model alias; get/list never return a raw value, resolveEnv does', async () => {
    env = makeTestEnv();
    const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
    env.deps.db.prepare("UPDATE profiles SET model = 'user-alias' WHERE id = 'gemini'").run();
    await profiles.setEnv('gemini', 'GEMINI_API_KEY', 'sk-1');
    await profiles.setEnv('gemini', 'REGION', 'x');
    expect(profiles.get('gemini')).toEqual({
      id: 'gemini', label: 'Gemini', provider: 'gemini', model: 'user-alias', env: { GEMINI_API_KEY: '••••', REGION: '••••' },
      // ticket 68: a key in its extra variables makes even the built-in account metered (confirm per project).
      kind: 'gemini-default', config: {}, metered: true, consentedProjects: [],
    });
    expect(profiles.listPublic().find((p) => p.id === 'gemini')?.env).toEqual({ GEMINI_API_KEY: '••••', REGION: '••••' });
    expect(await profiles.resolveEnv('gemini')).toEqual({ GEMINI_API_KEY: 'sk-1', REGION: 'x' });
  });

  it('masks every env value, whatever the key is called (verifier leak list)', async () => {
    env = makeTestEnv();
    const leaked = {
      DB_PASS: 'hunter2-very-secret',
      DATABASE_URL: 'postgres://admin:s3cret@db.example:5432/app',
      GITHUB_PAT: 'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      HTTP_PROXY_AUTH: 'user:passw0rd',
      GOOGLE_APPLICATION_CREDENTIALS_JSON: '{"type":"service_account","private_key":"-----BEGIN"}',
    };
    const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
    for (const [k, v] of Object.entries(leaked)) await profiles.setEnv('personal', k, v);
    const pub = profiles.listPublic().find((p) => p.id === 'personal');
    expect(Object.keys(pub?.env ?? {}).sort()).toEqual(Object.keys(leaked).sort());
    for (const [k, v] of Object.entries(leaked)) {
      expect(pub?.env[k]).toBe(`••••${v.slice(-2)}`);
      expect(JSON.stringify(pub)).not.toContain(v.slice(0, -2));
    }
  });

  it('404s unknown ids', async () => {
    env = makeTestEnv();
    const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
    expect(() => profiles.get('nope')).toThrow(expect.objectContaining({ code: RpcErrorCode.NotFound }));
    await expect(profiles.resolveEnv('nope')).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
  });
});

describe('ProfileService.setEnv (IDX-30 + IDX-34: the key is sealed, never stored as plaintext)', () => {
  it('sets and clears one env var; the row holds only a ref, the wire copy stays masked', async () => {
    env = makeTestEnv();
    const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
    const pub = await profiles.setEnv('gemini', 'GEMINI_API_KEY', 'AIza-test-key-123456');
    expect(pub.env).toEqual({ GEMINI_API_KEY: '••••56' });
    expect(rawEnv('gemini')).toEqual({ GEMINI_API_KEY: { kind: 'secret', ref: expect.any(String) } });
    expect(await profiles.resolveEnv('gemini')).toEqual({ GEMINI_API_KEY: 'AIza-test-key-123456' });
    const dump = JSON.stringify(env.deps.db.prepare('SELECT * FROM secrets').all()) + JSON.stringify(env.deps.db.prepare('SELECT * FROM profiles').all());
    expect(dump).not.toContain('AIza-test-key');
    expect((await profiles.setEnv('gemini', 'GEMINI_API_KEY', null)).env).toEqual({});
    expect(await profiles.resolveEnv('gemini')).toEqual({});
    expect(env.deps.db.prepare('SELECT COUNT(*) AS n FROM secrets').get()).toEqual({ n: 0 });
  });

  it('replacing a key drops the old ciphertext row', async () => {
    env = makeTestEnv();
    const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
    await profiles.setEnv('gemini', 'GEMINI_API_KEY', 'first-key-000001');
    await profiles.setEnv('gemini', 'GEMINI_API_KEY', 'second-key-00002');
    expect(env.deps.db.prepare('SELECT COUNT(*) AS n FROM secrets').get()).toEqual({ n: 1 });
    expect(profiles.get('gemini').env).toEqual({ GEMINI_API_KEY: '••••02' });
  });

  it('unknown profile is NotFound', async () => {
    env = makeTestEnv();
    await expect(new ProfileService(env.deps, unlockedSecrets(env.deps)).setEnv('nope', 'X', 'y')).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
  });

  it('saving while locked asks for the key (keyRequested) and waits; a provided key completes the save', async () => {
    env = makeTestEnv();
    const secrets = new SecretStore(env.deps);
    const profiles = new ProfileService(env.deps, secrets);
    expect(secrets.status()).toMatchObject({ state: 'locked', keyRequested: false, sealed: false });
    const saving = profiles.setEnv('gemini', 'GEMINI_API_KEY', 'AIza-waits-for-key-11');
    await Promise.resolve();
    expect(secrets.status()).toMatchObject({ state: 'locked', keyRequested: true });
    expect(env.eventsOf('secrets.changed').at(-1)).toMatchObject({ keyRequested: true });
    secrets.provide({ key: Buffer.alloc(32, 3), state: 'keychain', fresh: true });
    expect((await saving).env).toEqual({ GEMINI_API_KEY: '••••11' });
    expect(secrets.status()).toMatchObject({ state: 'keychain', sealed: true, keyRequested: false });
  });

  it('fails closed when the store is unavailable: refuses to save, nothing is written', async () => {
    env = makeTestEnv();
    const secrets = new SecretStore(env.deps);
    const profiles = new ProfileService(env.deps, secrets);
    const saving = profiles.setEnv('gemini', 'GEMINI_API_KEY', 'AIza-locked-1234');
    secrets.provide({ unavailable: SECRETS.copy.reasonBasicText });
    await expect(saving).rejects.toMatchObject({ code: RpcErrorCode.Conflict, message: SECRETS.copy.reasonBasicText });
    expect(secrets.status()).toMatchObject({ state: 'unavailable', message: SECRETS.copy.reasonBasicText });
    await expect(profiles.setEnv('gemini', 'GEMINI_API_KEY', 'AIza-locked-1234')).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    expect(rawEnv('gemini')).toEqual({});
    expect(env.deps.db.prepare('SELECT COUNT(*) AS n FROM secrets').get()).toEqual({ n: 0 });
  });
});

describe('ProfileService.encryptPlaintext (IDX-34 migration of pre-IDX-34 rows)', () => {
  it('seals every plaintext value, overwrites the row, and keeps the env usable', async () => {
    env = makeTestEnv();
    env.deps.db.prepare("UPDATE profiles SET env = ? WHERE id = 'gemini'").run(JSON.stringify({ GEMINI_API_KEY: 'AIza-legacy-plain-99' }));
    env.deps.db.prepare("INSERT INTO profiles (id, label, provider, env) VALUES ('bedrock', 'Bedrock', 'claude', ?)").run(JSON.stringify({ CLAUDE_CODE_USE_BEDROCK: '1' }));
    const ref: { p?: ProfileService } = {};
    const secrets = new SecretStore(env.deps, { hasPlaintext: () => ref.p?.hasPlaintext() ?? false });
    const profiles = new ProfileService(env.deps, secrets);
    ref.p = profiles;
    // Plaintext waiting to be migrated is what makes the desktop open the Keychain.
    expect(secrets.status()).toMatchObject({ state: 'locked', keyRequested: true, sealed: false });
    // Before unlock: legacy plaintext still masks on the wire and still resolves (it was never encrypted).
    expect(profiles.get('gemini').env).toEqual({ GEMINI_API_KEY: '••••99' });
    expect(await profiles.resolveEnv('bedrock')).toEqual({ CLAUDE_CODE_USE_BEDROCK: '1' });
    secrets.onUnlock(() => profiles.encryptPlaintext());
    secrets.provide({ key: Buffer.alloc(32, 7), state: 'keychain' });
    expect(rawEnv('gemini')).toEqual({ GEMINI_API_KEY: { kind: 'secret', ref: expect.any(String) } });
    expect(rawEnv('bedrock')).toEqual({ CLAUDE_CODE_USE_BEDROCK: { kind: 'secret', ref: expect.any(String) } });
    expect(JSON.stringify(env.deps.db.prepare('SELECT env FROM profiles').all())).not.toContain('AIza-legacy');
    expect(await profiles.resolveEnv('gemini')).toEqual({ GEMINI_API_KEY: 'AIza-legacy-plain-99' });
    expect(profiles.get('gemini').env).toEqual({ GEMINI_API_KEY: '••••99' });
    expect(profiles.encryptPlaintext()).toBe(0); // idempotent
    expect(secrets.status()).toMatchObject({ keyRequested: false, sealed: true });
  });

});
