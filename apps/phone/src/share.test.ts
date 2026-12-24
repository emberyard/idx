import { describe, expect, it } from 'vitest';
import { captureShare, stageDraft, takeShareDraft } from './share';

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
