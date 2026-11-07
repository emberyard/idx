import { describe, expect, it } from 'vitest';
import { captureShare, stageDraft, takeShareDraft } from './share';
import { enqueue, readOutbox, writeOutbox } from './outbox';

describe('share into New chat', () => {
  it('keeps shared text once and drops the query', () => {
    window.history.replaceState(null, '', '/?text=hello%20there&title=Note&url=https%3A%2F%2Fexample.com');
    const body = captureShare(window.location);
    expect(body).toContain('hello there');
    expect(body).toContain('https://example.com');
    expect(window.location.search).toBe('');
    expect(takeShareDraft()).toBe(body);
    expect(takeShareDraft()).toBe('');
  });

  it('stages a search miss for New chat to read once', () => {
    stageDraft('  ship the inbox  ');
    expect(takeShareDraft()).toBe('ship the inbox');
    expect(takeShareDraft()).toBe('');
  });
});

describe('outbox', () => {
  it('keeps a waiting message per chat and drops blanks', () => {
    writeOutbox({});
    const next = enqueue({}, 's1', '  ship it  ');
    writeOutbox(next);
    expect(readOutbox().s1).toEqual(['ship it']);
    expect(enqueue(next, 's1', '   ')).toBe(next);
    writeOutbox({});
    expect(readOutbox()).toEqual({});
  });
});
