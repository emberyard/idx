import { describe, expect, it } from 'vitest';
import { openDatabase } from '../db/database.js';
import { LastUsedStore, modelIfListed } from './last-used.js';

describe('IDX-827 LastUsedStore', () => {
  it('keeps model, mode and effort per CLI, merging each change', () => {
    const store = new LastUsedStore(openDatabase(':memory:'));
    expect(store.get('claude')).toEqual({});
    store.put('claude', { model: 'opus', mode: 'plan' });
    store.put('claude', { effort: 'high' });
    store.put('gemini', { model: 'gem-pro' });
    expect(store.get('claude')).toEqual({ model: 'opus', mode: 'plan', effort: 'high' });
    expect(store.get('gemini')).toEqual({ model: 'gem-pro' }); // one CLI never leaks into another
    store.put('claude', { effort: null }); // back to the CLI's default
    expect(store.get('claude')).toEqual({ model: 'opus', mode: 'plan' });
  });

  it('survives a restart: a new store over the same file reads the same rows', () => {
    const dir = `${process.env.TMPDIR ?? '/tmp'}/idx827-${process.pid}-${Date.now()}.db`;
    const first = new LastUsedStore(openDatabase(dir));
    first.put('cursor', { model: 'cur-a', mode: 'ask' });
    const second = new LastUsedStore(openDatabase(dir)); // the app started again
    expect(second.get('cursor')).toEqual({ model: 'cur-a', mode: 'ask' });
  });

  it('an unreadable row reads as nothing', () => {
    const db = openDatabase(':memory:');
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('lastUsed:grok', '{nope');
    expect(new LastUsedStore(db).get('grok')).toEqual({});
  });
});

describe('IDX-827 modelIfListed', () => {
  const aliases = ['default', 'auto'];
  it('keeps a model the CLI still lists, and the CLI default aliases', () => {
    expect(modelIfListed('opus', ['opus', 'sonnet'], aliases)).toBe('opus');
    expect(modelIfListed('auto', ['gem-pro'], aliases)).toBe('auto');
  });
  it('a model that vanished from the list falls back to the CLI default (undefined)', () => {
    expect(modelIfListed('old-model', ['opus', 'sonnet'], aliases)).toBeUndefined();
  });
  it('an unknown list keeps the pick; nothing remembered stays nothing', () => {
    expect(modelIfListed('opus', [], aliases)).toBe('opus');
    expect(modelIfListed(undefined, ['opus'], aliases)).toBeUndefined();
  });
});
