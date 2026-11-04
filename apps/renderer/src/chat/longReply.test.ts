import { describe, expect, it } from 'vitest';
import { LONG_REPLY } from '#config';
import { splitLongReply } from './longReply';

const para = (n: number, tag = 'line') => Array.from({ length: n }, (_, i) => `${tag} ${i + 1}`).join('\n');

describe('IDX-739 long reply fold', () => {
  it('leaves a short reply alone', () => {
    expect(splitLongReply(`Answer.\n\n## Detail\n${para(10)}`)).toBeNull();
  });
  it('keeps the opening block up to the first heading and folds the rest; head + rest is the original text', () => {
    const md = `The answer is yes.\nBecause of X.\n\n## Evidence\n${para(30)}\n\n## More\n${para(20)}`;
    const s = splitLongReply(md)!;
    expect(s.head).toBe('The answer is yes.\nBecause of X.');
    expect(s.rest.startsWith('## Evidence')).toBe(true);
    expect(s.restLines).toBe(1 + 30 + 1 + 20);
    expect(`${s.head}\n\n${s.rest}`).toBe(md);
    expect(LONG_REPLY.label(s.restLines)).toBe('Show all · 52 more lines');
  });
  it('a reply that opens with a heading keeps that heading and its block', () => {
    const md = `# Result\nYes.\n\n## Evidence\n${para(45)}`;
    expect(splitLongReply(md)!.head).toBe('# Result\nYes.');
  });
  it('ends the opening block after the first table', () => {
    const md = `Summary:\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nMore words.\n${para(45)}`;
    const s = splitLongReply(md)!;
    expect(s.head).toBe('Summary:\n\n| a | b |\n|---|---|\n| 1 | 2 |');
    expect(s.rest.startsWith('More words.')).toBe(true);
  });
  it('never cuts inside fenced code, and a reply with no break is not folded', () => {
    const md = `Intro.\n\n\`\`\`\n# not a heading\n${para(45)}\n\`\`\`\n`;
    expect(splitLongReply(md)).toBeNull();
  });
  it('a rest too small to be worth a fold is not folded', () => {
    const md = `${para(45)}\n\n## Tail\nx`;
    expect(splitLongReply(md)).toBeNull();
  });
});
