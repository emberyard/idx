import { describe, expect, it } from 'vitest';
import { makeProfile } from '../test/fixtures';
import { accountShortLabel, accountTag } from './shortName';

const main = makeProfile({ id: 'm', label: 'Main Claude Sub' });
const second = makeProfile({ id: 's', label: 'Second Claude Sub', kind: 'claude-keychain' });
const dub = makeProfile({ id: 'd', label: 'Claude Dubmate', kind: 'claude-keychain' });
const gem = makeProfile({ id: 'g', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const agy = makeProfile({ id: 'a', label: 'Antigravity Google', provider: 'gemini', kind: 'antigravity-google' });

describe('ticket 1402 account tag beside a model', () => {
  it('names the account only when its agent has several, by its short name', () => {
    const all = [main, second, dub, gem, agy];
    expect(accountTag(dub, all)).toBe('Dubmate');
    expect(accountTag(main, all)).toBe('Main');
    expect(accountTag(gem, all)).toBeNull(); // Antigravity is its own agent, not a second Gemini account
    expect(accountTag(agy, all)).toBeNull();
    expect(accountTag(undefined, all)).toBeNull();
    expect(accountShortLabel(agy, all)).toBe('Google');
  });
});
