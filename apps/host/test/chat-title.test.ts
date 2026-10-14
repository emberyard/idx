import { describe, expect, it } from 'vitest';
import { CHAT_TITLE } from '@idx/protocol/config';
import { cliTitle, shortTitle, titleParts } from '../src/projects/chat-title.js';

const wide = (s: string): number => Array.from(s).reduce((n, c) => n + (/[぀-鿿가-힣]/.test(c) ? 2 : 1), 0);

describe('shortTitle (IDX-180)', () => {
  it('takes the first sentence in sentence case', () => {
    expect(shortTitle('fix the sidebar. Then also update the tests and the docs please')).toBe('Fix the sidebar');
  });
  it('cuts a long sentence at a word with an ellipsis, within the width', () => {
    const t = shortTitle('Please refactor the authentication middleware so that it handles expired tokens gracefully');
    expect(t.endsWith('…')).toBe(true);
    expect(wide(t)).toBeLessThanOrEqual(CHAT_TITLE.maxWidth);
    expect(t).toBe('Please refactor the authentication…');
  });
  it('joins a too-short first sentence with the next', () => {
    expect(shortTitle('Hi. Can you explain how the build pipeline works?')).toBe('Hi. Can you explain how the build pipeline…');
  });
  it('drops code fences, including an unclosed one', () => {
    expect(shortTitle('```ts\nconst a = 1\n```\nWhy does this throw?')).toBe('Why does this throw?');
    expect(shortTitle('Explain this:\n```\nlots of code that never closes')).toBe('Explain this');
    expect(shortTitle('```\nonly code\n```')).toBe(CHAT_TITLE.codeOnly);
  });
  it('strips markdown, links and inline code', () => {
    expect(shortTitle('## **Fix** the `login` bug in [the docs](https://x.dev/a)')).toBe('Fix the login bug in the docs');
  });
  it('removes URLs; a URL-only message is named by its host', () => {
    expect(shortTitle('Summarise https://example.com/a/very/long/path?x=1 for me')).toBe('Summarise for me');
    expect(shortTitle('https://www.example.com/some/page')).toBe('example.com');
  });
  it('keeps the file name of pasted paths and drops bare directories', () => {
    expect(shortTitle('why does /Users/rahul/code/app/src/main.ts crash on start')).toBe('Why does main.ts crash on start');
    expect(shortTitle('look in /Users/rahul/code/app/ please')).toBe('Look in please');
  });
  it('drops a leading slash command and attachment markers', () => {
    expect(shortTitle('/review the diff on this branch')).toBe('The diff on this branch');
    expect(shortTitle('[Image #1] what is wrong here')).toBe('What is wrong here');
    expect(shortTitle('<command-name>/compact</command-name> keep the plan')).toBe('Keep the plan');
  });
  it('names empty or attachment-only messages', () => {
    expect(shortTitle('')).toBe('');
    expect(shortTitle('   \n ')).toBe('');
    expect(shortTitle('', { images: ['/tmp/Screenshot 2026-10-14 at 10.00.png'] })).toBe(CHAT_TITLE.screenshotOnly);
    expect(shortTitle('', { images: ['/tmp/photo.png'] })).toBe(CHAT_TITLE.imageOnly);
    expect(shortTitle('[Image #1]')).toBe(CHAT_TITLE.imageOnly);
    expect(shortTitle('@docs/spec.md')).toBe(CHAT_TITLE.fileOnly);
  });
  it('hard-cuts long unbroken text', () => {
    const t = shortTitle('a'.repeat(200));
    expect(wide(t)).toBeLessThanOrEqual(CHAT_TITLE.maxWidth);
    expect(t.endsWith('…')).toBe(true);
  });
  it('handles CJK by width and stops at 。', () => {
    expect(shortTitle('请帮我修复登录页面的错误。然后更新文档')).toBe('请帮我修复登录页面的错误');
    const t = shortTitle('请帮我修复登录页面的错误并且更新所有相关的文档和测试用例以及发布说明还有更多的内容');
    expect(wide(t)).toBeLessThanOrEqual(CHAT_TITLE.maxWidth);
    expect(t.endsWith('…')).toBe(true);
  });
  it('never splits an emoji', () => {
    const t = shortTitle(`${'👩‍👩‍👧‍👦'.repeat(40)}`);
    expect(t).not.toMatch(/\uD83D$|‍…$/);
    expect(t.endsWith('…')).toBe(true);
  });
  it('keeps tool names lowercase and softens shouting', () => {
    expect(shortTitle('npm install keeps failing')).toBe('npm install keeps failing');
    expect(shortTitle('iPhone build is broken')).toBe('iPhone build is broken');
    expect(shortTitle('FIX THE LOGIN BUG NOW')).toBe('Fix the login bug now');
  });
  it('does not end a sentence on e.g. or a version number', () => {
    expect(shortTitle('Upgrade to v1.2.3 e.g. for the build tool and the runtime')).toBe('Upgrade to v1.2.3 e.g. for the build tool…');
  });
});

describe('titleParts / cliTitle', () => {
  it('keeps the full text only when the title is shorter', () => {
    const long = 'Please refactor the authentication middleware so that it handles expired tokens gracefully';
    const p = titleParts(long);
    expect(p.title).toBe('Please refactor the authentication…');
    expect(p.full).toBe(long);
    expect(titleParts('Fix the bug')).toEqual({ title: 'Fix the bug', full: undefined });
    expect(titleParts('')).toEqual({ title: 'New chat', full: undefined });
  });
  it('shortens a long CLI summary too', () => {
    const r = cliTitle('Understand how the API router handles nested resource authorisation and caching')!;
    expect(wide(r.title)).toBeLessThanOrEqual(CHAT_TITLE.maxWidth);
    expect(r.full).toContain('authorisation');
    expect(cliTitle('Fix auth bug')).toEqual({ title: 'Fix auth bug', full: undefined });
    expect(cliTitle('   ')).toBeUndefined();
  });
});
