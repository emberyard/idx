import { describe, expect, it } from 'vitest';
import { SMART_TITLES, cleanSmartTitle, sameTopic } from '../src/config.js';

describe('cleanSmartTitle (IDX-1766)', () => {
  it('keeps a short plain name', () => {
    expect(cleanSmartTitle('Higgsfield video tests')).toBe('Higgsfield video tests');
    expect(cleanSmartTitle('IDX release 0.1.100')).toBe('IDX release 0.1.100');
  });
  it('cuts colon, list and ampersand tails', () => {
    expect(cleanSmartTitle('Higgsfield playground: AI video tests, UGC ads, Kling 4.5 stories')).toBe('Higgsfield playground');
    expect(cleanSmartTitle('Video tests & client content')).toBe('Video tests');
    expect(cleanSmartTitle('Venice refusal bug, retries, logs')).toBe('Venice refusal bug');
  });
  it('strips emoji, quotes and trailing punctuation', () => {
    expect(cleanSmartTitle('\u{1F680} "Venice refusal bug".')).toBe('Venice refusal bug');
    expect(cleanSmartTitle('Venice refusal bug!!')).toBe('Venice refusal bug');
  });
  it('cuts a long title at a word boundary', () => {
    const t = cleanSmartTitle('Rewriting the sidebar chat list ordering rules again')!;
    expect(t.length).toBeLessThanOrEqual(SMART_TITLES.titleMax);
    expect(t).toBe('Rewriting the sidebar chat');
  });
  it('rejects one word, empty and generic names', () => {
    expect(cleanSmartTitle('Refactor')).toBeNull();
    expect(cleanSmartTitle('')).toBeNull();
    expect(cleanSmartTitle(undefined)).toBeNull();
    expect(cleanSmartTitle('Fix bug')).toBeNull();
    expect(cleanSmartTitle('New chat')).toBeNull();
  });
});

describe('sameTopic (IDX-1766)', () => {
  it('shares most words means same topic', () => {
    expect(sameTopic('Higgsfield video tests', 'Higgsfield video ads')).toBe(true);
    expect(sameTopic('Venice refusal bug', 'venice refusal bug fix')).toBe(true);
  });
  it('a different topic is not', () => {
    expect(sameTopic('Higgsfield video tests', 'IDX release 0.1.100')).toBe(false);
    expect(sameTopic('Venice refusal bug', 'Sidebar chat order')).toBe(false);
  });
});
