import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MODELS } from '@idx/protocol/config';
import type { ModelOption } from '@idx/protocol/driver';
import { ModelCache, toModelInfo } from '../src/sessions/model-cache.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

// Synthetic ids only: the real list always comes from the CLI at runtime.
const LIST: ModelOption[] = [
  { value: MODELS.defaultAlias, displayName: 'Default (recommended)', description: 'Fam A 5.1', supportsAutoMode: true, resolvedModel: 'fam-a-5-1' },
  { value: 'fam-b', displayName: 'Fam B 5.5', description: 'Big', supportsAutoMode: true, resolvedModel: 'fam-b-5-5' },
  { value: 'fam-a', displayName: 'Fam A 5.1', description: '', supportsAutoMode: false },
];

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

const cacheFile = () => join(env.deps.paths.root, MODELS.cacheFile);

describe('model cache (IDX-10 item 1)', () => {
  it('serves an empty list when no driver ever reported models', async () => {
    env = makeSessionEnv();
    expect(await env.sessions.models(undefined)).toEqual([]);
  });

  it('caches the list a live Claude driver reports at start, in CLI order, marking the default row', async () => {
    env = makeSessionEnv({ configure: (d) => { d.models = LIST; } });
    await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const expected = [
      { value: MODELS.defaultAlias, displayName: 'Default (recommended)', description: 'Fam A 5.1', resolvedModel: 'fam-a-5-1', isDefault: true },
      { value: 'fam-b', displayName: 'Fam B 5.5', description: 'Big', resolvedModel: 'fam-b-5-5' },
      { value: 'fam-a', displayName: 'Fam A 5.1' },
    ];
    await expect.poll(() => existsSync(cacheFile())).toBe(true);
    // No session id: the host serves the cache.
    expect(await env.sessions.models(undefined)).toEqual(expected);
    // A fresh service over the same data dir (host restart) still has it.
    expect(new ModelCache(cacheFile()).read()).toEqual(expected);
  });

  it('a live session refreshes the cache; a session that is not live falls back to it', async () => {
    env = makeSessionEnv({ configure: (d) => { d.models = LIST; } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().models = [LIST[1]!];
    expect((await env.sessions.models(s.id)).map((m) => m.value)).toEqual(['fam-b']);
    await env.sessions.archive(s.id);
    expect((await env.sessions.models(s.id)).map((m) => m.value)).toEqual(['fam-b']);
  });

  it('never overwrites a good cache with an empty list, and ignores a corrupt file', async () => {
    env = makeSessionEnv();
    writeFileSync(cacheFile(), '{not json');
    expect(await env.sessions.models(undefined)).toEqual([]);
    const cache = new ModelCache(cacheFile());
    cache.write([{ value: 'fam-a', displayName: 'Fam A' }]);
    cache.write([]);
    expect(JSON.parse(readFileSync(cacheFile(), 'utf8')).models).toEqual([{ value: 'fam-a', displayName: 'Fam A' }]);
  });
});

describe('IDX-310: what the CLI says a model can do is kept', () => {
  it('toModelInfo keeps supportsEffort, effortLevels and supportsFastMode, and adds nothing when the CLI said nothing', () => {
    const full: ModelOption = { value: 'fam-b', displayName: 'Fam B', description: '', supportsAutoMode: true, supportsEffort: true, effortLevels: ['low', 'high'], supportsFastMode: true };
    expect(toModelInfo(full)).toMatchObject({ supportsEffort: true, effortLevels: ['low', 'high'], supportsFastMode: true });
    const bare = toModelInfo({ value: 'fam-a', displayName: 'Fam A', description: '', supportsAutoMode: false });
    expect(bare).not.toHaveProperty('supportsEffort');
    expect(bare).not.toHaveProperty('effortLevels');
    expect(bare).not.toHaveProperty('supportsFastMode');
  });
});
