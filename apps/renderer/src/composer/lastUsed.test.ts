import { afterEach, describe, expect, it } from 'vitest';
import { chatOptionsForProject, rememberChatOptions } from './chatOptionsPrefs';
import { preferredModel, rememberModel } from './modelPrefs';

afterEach(() => { try { localStorage.clear(); } catch { /* none */ } });

describe('ticket 827: a new chat starts on what that CLI was last used with', () => {
  it('remembers the model per CLI, in any project, and never across CLIs', () => {
    rememberModel('p1', 'gem-pro', 'gemini');
    rememberModel('p1', 'cur-a', 'cursor');
    rememberModel('p1', 'g-fast', 'grok');
    expect(preferredModel('p2', 'gemini')).toBe('gem-pro'); // another project
    expect(preferredModel(null, 'cursor')).toBe('cur-a'); // a chat with no project
    expect(preferredModel('p2', 'grok')).toBe('g-fast');
    rememberModel('p2', 'gem-flash', 'gemini'); // the latest pick wins
    expect(preferredModel('p3', 'gemini')).toBe('gem-flash');
    expect(preferredModel('p1', 'gemini')).toBe('gem-pro'); // the project's own pick still comes first
    expect(preferredModel('p3', 'cursor')).toBe('cur-a');
  });

  it('a model picked with no project is still remembered', () => {
    rememberModel(null, 'cur-b', 'cursor');
    expect(preferredModel('p9', 'cursor')).toBe('cur-b');
  });

  it('effort: the last level chosen with Claude / Grok applies to a new chat in any project; Default clears it', () => {
    rememberChatOptions('p1', { effort: 'high', fastMode: true });
    rememberChatOptions('p1', { effort: 'low' }, 'grok');
    expect(chatOptionsForProject('p2')).toEqual({ effort: 'high' }); // effort only travels; fast mode stays per project
    expect(chatOptionsForProject('p1')).toEqual({ effort: 'high', fastMode: true });
    expect(chatOptionsForProject('p2', 'grok')?.effort).toBe('low');
    rememberChatOptions('p1', {});
    expect(chatOptionsForProject('p2')).toBeUndefined();
    expect(chatOptionsForProject('p2', 'grok')?.effort).toBe('low'); // Grok keeps its own
  });

  it('survives a restart: a fresh read of storage gives the same defaults', async () => {
    rememberModel('p1', 'gem-pro', 'gemini');
    rememberChatOptions('p1', { effort: 'xhigh' });
    // A restart re-evaluates the modules against the same storage.
    const { vi } = await import('vitest');
    vi.resetModules();
    const models = await import('./modelPrefs');
    const options = await import('./chatOptionsPrefs');
    expect(models.preferredModel('other', 'gemini')).toBe('gem-pro');
    expect(options.chatOptionsForProject('other')).toEqual({ effort: 'xhigh' });
  });
});
