import { describe, expect, it } from 'vitest';
import { notaryAuthArgs } from '../../scripts/finalize-dmg.ts';

describe('finalize-dmg: notarytool credentials (IDX-1282)', () => {
  it('uses the App Store Connect API key when it is set, even beside an Apple ID', () => {
    const args = notaryAuthArgs({ APPLE_API_KEY: '/k.p8', APPLE_API_KEY_ID: 'KID', APPLE_API_ISSUER: 'ISS', APPLE_ID: 'a@b.c', APPLE_APP_SPECIFIC_PASSWORD: 'x', APPLE_TEAM_ID: 'T' });
    expect(args).toEqual(['--key', '/k.p8', '--key-id', 'KID', '--issuer', 'ISS']);
  });
  it('falls back to Apple ID + app-specific password + team', () => {
    expect(notaryAuthArgs({ APPLE_ID: 'a@b.c', APPLE_APP_SPECIFIC_PASSWORD: 'x', APPLE_TEAM_ID: 'T' })).toEqual(['--apple-id', 'a@b.c', '--password', 'x', '--team-id', 'T']);
  });
  it('refuses a half-set API key rather than quietly using another credential', () => {
    expect(() => notaryAuthArgs({ APPLE_API_KEY: '/k.p8', APPLE_ID: 'a', APPLE_APP_SPECIFIC_PASSWORD: 'x', APPLE_TEAM_ID: 'T' })).toThrow(/must all be set/);
  });
  it('refuses when there is no credential at all', () => {
    expect(() => notaryAuthArgs({})).toThrow(/no notarization credentials/);
  });
});
