import { describe, expect, it } from 'vitest';
import { CHAT_LINK, chatHref, chatIdFromHref, chatLinkMarkdown, chatReferenceText, chatRefsIn, stripChatRef } from '../src/config-chat-links.js';

const ID = '0b6f2c3e-8a1d-4c1e-9a77-3d2b1f0e9c55';

describe('IDX-1497 chat links', () => {
  it('writes idx://chat/<id> and a Markdown link with the title as its text', () => {
    expect(chatHref(ID)).toBe(`idx://chat/${ID}`);
    expect(chatLinkMarkdown('Fix the login bug', ID)).toBe(`[Fix the login bug](idx://chat/${ID})`);
  });

  it('escapes brackets, folds lines, clips long titles and falls back when there is no title', () => {
    expect(chatLinkMarkdown('a [b] \\ c\nd', ID)).toBe(`[a \\[b\\] \\\\ c d](idx://chat/${ID})`);
    expect(chatLinkMarkdown('', ID)).toBe(`[${CHAT_LINK.copy.fallbackText}](idx://chat/${ID})`);
    expect(chatLinkMarkdown(null, ID)).toBe(`[${CHAT_LINK.copy.fallbackText}](idx://chat/${ID})`);
    const long = chatLinkMarkdown('x'.repeat(300), ID)!;
    expect(long.indexOf('](')).toBeLessThanOrEqual(CHAT_LINK.textMaxChars + 1);
  });

  it('refuses an id a link may not carry', () => {
    for (const bad of ['', 'a/b', 'a?b', 'a b', '../x', 'x'.repeat(CHAT_LINK.idMaxChars + 1), 'é']) {
      expect(chatHref(bad)).toBeNull();
      expect(chatLinkMarkdown('t', bad)).toBeNull();
    }
  });

  it('reads back only an exact chat link', () => {
    expect(chatIdFromHref(`idx://chat/${ID}`)).toBe(ID);
    expect(chatIdFromHref(`IDX://Chat/${ID}/`)).toBe(ID);
    expect(chatIdFromHref(`idx-nightly://chat/${ID}`)).toBe(ID);
    for (const bad of [
      `idx://chat/${ID}?send=hi`, `idx://chat/${ID}#x`, `idx://pair?code=1`, `idx://chat/`, `idx://chat/a/b`,
      `idx://user@chat/${ID}`, `idx://chat:80/${ID}`, `idx://chat/%2e%2e`, `https://chat/${ID}`, `javascript://chat/${ID}`,
      `idx:chat/${ID}`, `idx:///chat/${ID}`, undefined, null, `idx://chat/${'a'.repeat(300)}`,
    ]) expect(chatIdFromHref(bad as string)).toBeNull();
  });
});

describe('ticket 1758 chat references', () => {
  const OTHER = '11111111-2222-4333-8444-555555555555';
  it('copies the link with the title, then the bare id', () => {
    expect(chatReferenceText('Fix [it]', ID)).toBe(`[Fix \\[it\\]](idx://chat/${ID})\n${ID}`);
    expect(chatReferenceText('x', 'a/b')).toBeNull();
  });
  it('finds links and bare UUIDs once each, in order, and nothing else', () => {
    expect(chatRefsIn(`see [A](idx://chat/${ID}) and ${OTHER} and ${ID}`)).toEqual([ID, OTHER]);
    expect(chatRefsIn('idx-nightly://chat/abc_1-x')).toEqual(['abc_1-x']);
    expect(chatRefsIn('no id here, 1234 or idx://pair?code=1')).toEqual([]);
    expect(chatRefsIn(undefined)).toEqual([]);
  });
  it('strips one chat from a text and keeps the rest', () => {
    const text = `Look at [A \\] b](idx://chat/${ID})\n${ID}\nand ${OTHER}`;
    expect(stripChatRef(text, ID)).toBe(`Look at\n\nand ${OTHER}`.replace('\n\n', '\n\n'));
    expect(chatRefsIn(stripChatRef(text, ID))).toEqual([OTHER]);
  });
});
