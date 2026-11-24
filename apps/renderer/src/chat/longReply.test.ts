import { describe, expect, it } from 'vitest';
import { LONG_REPLY } from '#config';
import { headingsOf, splitLongReply } from './longReply';

const para = (n: number, tag = 'line') => Array.from({ length: n }, (_, i) => `${tag} ${i + 1}`).join('\n');

describe('IDX-739 long reply fold (compact: Show long answers in full off)', () => {
  it('leaves a short reply alone', () => {
    expect(splitLongReply(`Answer.\n\n## Detail\n${para(10)}`, 'compact')).toBeNull();
  });
  it('keeps the opening block up to the first heading and folds the rest; head + rest is the original text', () => {
    const md = `The answer is yes.\nBecause of X.\n\n## Evidence\n${para(30)}\n\n## More\n${para(20)}`;
    const s = splitLongReply(md, 'compact')!;
    expect(s.head).toBe('The answer is yes.\nBecause of X.');
    expect(s.rest.startsWith('## Evidence')).toBe(true);
    expect(s.restLines).toBe(1 + 30 + 1 + 20);
    expect(`${s.head}\n\n${s.rest}`).toBe(md);
    expect(LONG_REPLY.label(s.restLines)).toBe('Show all · 52 more lines');
  });
  it('a reply that opens with a heading keeps that heading and its block', () => {
    const md = `# Result\nYes.\n\n## Evidence\n${para(45)}`;
    expect(splitLongReply(md, 'compact')!.head).toBe('# Result\nYes.');
  });
  it('ends the opening block after the first table', () => {
    const md = `Summary:\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nMore words.\n${para(45)}`;
    const s = splitLongReply(md, 'compact')!;
    expect(s.head).toBe('Summary:\n\n| a | b |\n|---|---|\n| 1 | 2 |');
    expect(s.rest.startsWith('More words.')).toBe(true);
  });
  it('never cuts inside fenced code, and a reply with no break is not folded', () => {
    const md = `Intro.\n\n\`\`\`\n# not a heading\n${para(45)}\n\`\`\`\n`;
    expect(splitLongReply(md, 'compact')).toBeNull();
  });
  it('a rest too small to be worth a fold is not folded', () => {
    const md = `${para(45)}\n\n## Tail\nx`;
    expect(splitLongReply(md, 'compact')).toBeNull();
  });
});

/** ticket 940: Rahul's answer: a first sentence, then headings, five-column tables, lists and code spans, about 70 lines. */
const table = (rows: number) => ['| Model | Price | Status | Context | Repo |', '|---|---|---|---|---|', ...Array.from({ length: rows }, (_, i) => `| m-${i} | $${i}.10 | ok | ${i}k | \`org/m-${i}\` |`)].join('\n');
const rahul = ['All six primary ids exist; two fallbacks are gated.', '', '## What I checked', '', table(12), '', '- every id looked up live', '- `m-3` returns **404**', '', '## Throughput', '', table(8), '', '## Fallback options', '', table(6), '', '## Recommendation', '', 'Use `m-2` at batch 64.', '- next: run it tonight', '- decision: approve $4'].join('\n');

describe('ticket 940 long answers in full (the default)', () => {
  it('a 70-line answer with tables is never folded (it was cut to its first sentence)', () => {
    expect(rahul.split('\n').length).toBeGreaterThan(50);
    expect(splitLongReply(rahul)).toBeNull();
    expect(splitLongReply(rahul, 'full')).toBeNull();
    expect(splitLongReply(rahul, 'compact')!.head).toBe('All six primary ids exist; two fallbacks are gated.');
  });
  it(`folds only past ${LONG_REPLY.hugeAfterLines} lines`, () => {
    expect(splitLongReply(para(LONG_REPLY.hugeAfterLines))).toBeNull();
    expect(splitLongReply(`${para(LONG_REPLY.hugeAfterLines)}\n\n${para(10, 'more')}`)).not.toBeNull();
  });
  it('a very large answer shows a big opening (not one sentence), cuts at a heading, and says what the fold holds', () => {
    const md = 'Audit done.\n\n' + Array.from({ length: 12 }, (_, s) => `## Part ${s + 1}\n\n${para(48, `p${s}`)}`).join('\n\n');
    const s = splitLongReply(md)!;
    expect(s.head.split('\n').filter((l) => l.trim()).length).toBeGreaterThanOrEqual(LONG_REPLY.hugeHeadLines);
    expect(s.rest.startsWith('## Part 5')).toBe(true);
    expect(`${s.head}\n\n${s.rest}`).toBe(md);
    expect(s.sections.slice(0, 2)).toEqual(['Part 5', 'Part 6']);
    expect(LONG_REPLY.holds(s.sections.slice(0, 2), s.sections.length - 2)).toBe('Part 5, Part 6 and 6 more sections');
  });
  it('never cuts a table or a code block in two', () => {
    const big = `Spend:\n\n${table(LONG_REPLY.hugeAfterLines + 20)}\n\nThat is all.\n${para(20)}`;
    const s = splitLongReply(big)!;
    expect(s.rest.startsWith('That is all.')).toBe(true);
    expect(s.head).toContain(`| m-${LONG_REPLY.hugeAfterLines + 19} |`);
    const code = `Intro.\n\n\`\`\`\n${para(LONG_REPLY.hugeAfterLines + 10)}\n\`\`\`\n\nAfter.\n${para(20)}`;
    const c = splitLongReply(code)!;
    expect(c.head.endsWith('```')).toBe(true);
  });
  it('heading titles read as plain words', () => {
    expect(headingsOf('## **Part 2**: `costs`\n```\n# not a heading\n```\n### [Link](x) ##')).toEqual(['Part 2: costs', 'Link']);
  });
  it('a heading keeps underscores in names', () => {
    expect(headingsOf('## retry_count\n## src/use_history.ts')).toEqual(['retry_count', 'src/use_history.ts']);
  });
  it('a sample fence inside a longer fence is not a cut', () => {
    const inner = '```\n# inside\n~~~\n## still inside the outer fence\n```';
    const body = `Intro.\n\n${inner}\n\n## After\n${'line\n'.repeat(LONG_REPLY.foldAfterLines)}`;
    const s = splitLongReply(body, 'compact');
    expect(s).not.toBeNull();
    expect(s!.head).toContain('## still inside the outer fence');
    expect(s!.rest.startsWith('## After')).toBe(true);
  });
});
