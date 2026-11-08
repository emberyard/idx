import { afterEach, describe, expect, it } from 'vitest';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { rememberMode, modeForProject } from '../store/modes';
import { rememberProfile, profileForProject } from '../store/profiles';
import { rememberModel, preferredModel } from './modelPrefs';
import { rememberChatOptions, chatOptionsForProject } from './chatOptionsPrefs';
import { resetCliMemory } from './cliMemory';
import { makeProfile } from '../test/fixtures';

afterEach(() => { localStorage.clear(); usePrefs.setState(sanitizePrefs({})); });

const claude = makeProfile({ id: 'personal', label: 'Personal', provider: 'claude' });
const work = makeProfile({ id: 'work', label: 'Work', provider: 'claude' });
const gem = makeProfile({ id: 'gem', label: 'Gem', provider: 'gemini', kind: 'gemini-default' });
const gem2 = makeProfile({ id: 'gem2', label: 'Gem two', provider: 'gemini', kind: 'gemini-default' });

describe('ticket 1126: last used per CLI, then reset', () => {
  it('keeps the account last used with each CLI, project first', () => {
    usePrefs.setState(sanitizePrefs({ newChatCli: 'last' }));
    rememberProfile('p1', 'work', 'claude');
    rememberProfile('p2', 'gem', 'gemini');
    expect(profileForProject([claude, work, gem, gem2], 'p9')).toBe('gem');
    usePrefs.getState().update({ newChatCli: 'claude' });
    expect(profileForProject([claude, work, gem], 'p9')).toBe('work');
    expect(profileForProject([claude, work], 'p1')).toBe('work');
  });

  it('a missing account falls through', () => {
    rememberProfile(null, 'gone', 'gemini');
    expect(profileForProject([gem], 'p1')).toBe('gem');
  });

  it('reset clears that CLI only', () => {
    rememberMode('p1', 'plan', 'claude');
    rememberMode('p1', 'auto', 'grok');
    rememberModel('p1', 'opus');
    rememberModel('p1', 'g-fast', 'grok');
    rememberChatOptions('p1', { effort: 'high' });
    rememberChatOptions('p1', { effort: 'low' }, 'grok');
    rememberProfile('p1', 'work', 'claude');
    resetCliMemory('claude');
    expect(modeForProject('p1', 'claude')).not.toBe('plan');
    expect(modeForProject('p1', 'grok')).toBe('auto');
    expect(preferredModel('p1')).toBeNull();
    expect(preferredModel('p1', 'grok')).toBe('g-fast');
    expect(chatOptionsForProject('p2')).toBeUndefined();
    expect(chatOptionsForProject('p1', 'grok')?.effort).toBe('low');
  });
});
