import { afterEach, describe, expect, it } from 'vitest';
import { GOOGLE_ROUTES, googleRoute } from '@idx/protocol/config';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

describe('IDX-285 the Code Assist licence note is saved as typed and nothing else', () => {
  let t: TestEnv | undefined;
  afterEach(() => { t?.cleanup(); t = undefined; });
  const profiles = (): ProfileService => { t = makeTestEnv(); return new ProfileService(t.deps, unlockedSecrets(t.deps), { prepareFolder: async () => undefined }); };

  it('is stored on a Gemini Google sign-in and the route follows it; only "yes" is accepted', async () => {
    const p = profiles();
    const plain = await p.create('gemini-google', 'No note', {});
    expect(googleRoute('gemini-google', plain.config)?.route).toBe('not-confirmed');
    const noted = await p.create('gemini-google', 'Noted', { codeAssistLicence: GOOGLE_ROUTES.licenceValue });
    expect(noted.config?.codeAssistLicence).toBe('yes');
    expect(googleRoute('gemini-google', noted.config)?.route).toBe('gemini-cli');
    await expect(p.create('gemini-google', 'Bad', { codeAssistLicence: 'maybe' })).rejects.toThrow();
  });
});
