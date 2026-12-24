import { describe, expect, it } from 'vitest';
import { CHAT_LINK, chatLinkMarkdown, chatReferenceText, chatTextParts, mayNameAChat, plainChatSnippet, plainChatText, type ChatTextPart } from '../src/config-chat-links.js';

const A = 'a2e141a4-2b97-4a7a-a1ed-4e3b58ad0f2a';
const B = '0b6f2c3e-8a1d-4c1e-9a77-3d2b1f0e9c55';
const UNKNOWN = '11111111-2222-4333-8444-555555555555';
const NAMES: Record<string, string> = { [A]: 'Conversations and replies', [B]: 'Launch copy' };
const nameOf = (id: string): string | undefined => NAMES[id];
const knows = (id: string): boolean => id in NAMES;
const chats = (text: string) => chatTextParts(text, knows).filter((p): p is Extract<ChatTextPart, { kind: 'chat' }> => p.kind === 'chat');
const link = (title: string, id: string): string => chatLinkMarkdown(title, id)!;

describe('IDX-1884 a chat named in a text', () => {
  it('a link followed by its own id (the old Copy chat reference) is one chip, and Copy now gives the link alone', () => {
    const said = `follow up ${link('conversations and replies', A)}\n${A} this chat is responsible`;
    expect(chats(said)).toEqual([{ kind: 'chat', raw: `${link('conversations and replies', A)}\n${A}`, id: A, label: 'conversations and replies', bare: false }]);
    expect(plainChatText(said, nameOf)).toBe('follow up Conversations and replies this chat is responsible');
    expect(plainChatText(said)).toBe('follow up conversations and replies this chat is responsible');
    expect(chatReferenceText('x y', A)).toBe(`[x y](idx://chat/${A})`);
  });

  it('a bare address is a chip; a bare id only when the chat is known', () => {
    expect(chats(`see idx://chat/${UNKNOWN}.`).map((c) => [c.id, c.label, c.bare])).toEqual([[UNKNOWN, null, false]]);
    expect(chats(`see <idx-nightly://chat/abc>`).map((c) => c.id)).toEqual(['abc']);
    expect(chats(`ask ${B}, not ${UNKNOWN}`).map((c) => [c.id, c.bare])).toEqual([[B, true]]);
    expect(plainChatText(`see idx://chat/${UNKNOWN}?`)).toBe(`see ${CHAT_LINK.copy.fallbackText}?`);
    expect(plainChatText(`not ${UNKNOWN}`, nameOf)).toBe(`not ${UNKNOWN}`);
  });

  it('leaves code, paths, URLs and near-links alone', () => {
    const untouched = [
      `\`${link('x', A)}\``, `\`\`\`\n${link('x', A)}\n${A}\n\`\`\``, `~~~sh\nidx://chat/${A}\n~~~`, `\`\`\`\nstill open ${A}`,
      `~/.claude/projects/x/${A}.jsonl`, `https://example.com/?id=${A}`, `https://example.com/c/${A}`, `run-${A}`, `${A}-old`,
      `idx://chat/${A}?send=hi`, `idx://chat/${A}#x`, `idx://chat/a/b`, `idx://pair?code=1`,
    ];
    for (const text of untouched) {
      expect(chats(text), text).toEqual([]);
      expect(plainChatText(text, nameOf)).toBe(text);
    }
    expect(chats(`a \`tick then ${link('x', A)}`).length).toBe(1); // a lone backtick is just a character
    expect(chats(link('fix `npm` [again]', A))[0]?.label).toBe('fix `npm` [again]');
  });

  it('a title or preview cut in the middle of a link keeps the name', () => {
    expect(plainChatText(`Hand off to [Launch copy](idx://chat/0b6f2c…`)).toBe('Hand off to Launch copy…');
  });

  it('a label that is only the address or the id is no name', () => {
    expect(chats(`[idx://chat/${A}](idx://chat/${A})`)[0]?.label).toBeNull();
    expect(chats(`[${A}](idx://chat/${A})`)[0]?.label).toBeNull();
  });

  it('random texts: never loses or changes any other text, and code is never read', () => {
    let seed = 1884;
    const rnd = (n: number): number => { seed = (seed * 48271) % 0x7fffffff; return seed % n; };
    const pick = <T,>(xs: readonly T[]): T => xs[rnd(xs.length)]!;
    const words = ['fix', 'the', 'reel', 'ask', 'x=1', 'v2.0', 'déjà', '日本', '🙂', 'a_b', '*bold*', '1234', 'e2e', 'a/b', '(see)', 'now?', 'end.'];
    /** [what is in the text, what a plain line must say instead] */
    const piece = (): [string, string] => {
      const id = pick([A, B, UNKNOWN]);
      const title = pick(['Signing', 'a [b] c', 'back\\slash', 'x'.repeat(30)]);
      const shown = nameOf(id) ?? title;
      switch (rnd(8)) {
        case 0: return [link(title, id), shown];
        case 1: return [`${link(title, id)}${pick(['\n', ' ', '\n  '])}${id}`, shown];
        case 2: return [`idx://chat/${id}`, nameOf(id) ?? CHAT_LINK.copy.fallbackText];
        case 3: return [id, nameOf(id) ?? id];
        case 4: { const c = `\`${pick([id, link(title, id), `idx://chat/${id}`])}\``; return [c, c]; }
        case 5: { const c = `\n\`\`\`\n${link(title, id)}\n${id}\n\`\`\`\n`; return [c, c]; }
        default: { const w = Array.from({ length: 1 + rnd(4) }, () => pick(words)).join(' '); return [w, w]; }
      }
    };
    for (let round = 0; round < 4000; round += 1) {
      const made = Array.from({ length: rnd(9) }, piece);
      const sep = (): string => pick([' ', '\n', '\n\n', ', ']);
      let text = ''; let want = '';
      let after = '';
      for (const [raw, plain] of made) {
        // A chat's own id right after its link is the old Copy chat reference (one chip, checked above): keep the two apart here.
        if (after && /idx:\/\/chat\//.test(after) && after.includes(raw)) { text += ', '; want += ', '; }
        const s = sep(); text += raw + s; want += plain + s; after = raw;
      }
      expect(chatTextParts(text, knows).map((p) => p.raw).join(''), text).toBe(text);
      expect(plainChatText(text, nameOf), JSON.stringify(text)).toBe(want);
    }
  });

  it('random noise: the pieces always join back to the text', () => {
    let seed = 7;
    const rnd = (n: number): number => { seed = (seed * 48271) % 0x7fffffff; return seed % n; };
    const bits = ['[', ']', '(', ')', '`', '```', '~~~', '\\', '\n', ' ', '<', '>', '"', 'idx://chat/', 'idx-nightly://chat/', A, A.slice(0, 14), 'ab', '.', '?', '#', '/', '-', '…'];
    for (let round = 0; round < 6000; round += 1) {
      const text = Array.from({ length: rnd(24) }, () => bits[rnd(bits.length)]!).join('');
      const parts = chatTextParts(text, knows);
      expect(parts.map((p) => p.raw).join(''), JSON.stringify(text)).toBe(text);
      for (const p of parts) if (p.kind === 'chat') expect(p.raw).toContain(p.id);
      if (!mayNameAChat(text)) expect(parts.every((p) => p.kind === 'text')).toBe(true);
    }
  });

  it('stays quick on a hostile text', () => {
    const text = `${'['.repeat(20000)}${'a'.repeat(20000)} idx://chat/x ${'` '.repeat(5000)}`;
    const from = Date.now();
    chatTextParts(text, knows);
    expect(Date.now() - from).toBeLessThan(2000);
  });
});

describe('IDX-1884 a search snippet keeps its marks on the right words', () => {
  const id = 'a2e141a4-2b97-4a7a-a1ed-4e3b58ad0f2a';
  const marked = (snippet: string, words: string[]) => words.map((w) => [snippet.indexOf(w), w.length] as [number, number]);
  const shown = (r: { snippet: string; matches: Array<[number, number]> }) => r.matches.map(([a, n]) => r.snippet.slice(a, a + n));

  it('a match before and after a named chat moves with the text', () => {
    const s = `deploy it, see [Launch copy](idx://chat/${id}) ${id} then deploy again`;
    const r = plainChatSnippet(s, [[0, 6], [s.lastIndexOf('deploy'), 6]]);
    expect(r.snippet).toBe('deploy it, see Launch copy then deploy again');
    expect(shown(r)).toEqual(['deploy', 'deploy']);
  });

  it('a match inside the name or the address marks the whole name', () => {
    const s = `see [Launch copy](idx://chat/${id}) now`;
    expect(shown(plainChatSnippet(s, marked(s, ['copy'])))).toEqual(['Launch copy']);
    expect(shown(plainChatSnippet(s, marked(s, ['a2e141a4'])))).toEqual(['Launch copy']);
    expect(shown(plainChatSnippet(s, marked(s, ['now'])))).toEqual(['now']);
  });

  it('a link cut in half at either end of the snippet leaves the words', () => {
    const head = `\u2026nversations](idx://chat/${id}) ${id} all the replies`;
    const h = plainChatSnippet(head, marked(head, ['replies']));
    expect(h.snippet).toBe('\u2026nversations all the replies');
    expect(shown(h)).toEqual(['replies']);
    const tail = 'see [Launch copy](idx://chat/a2e1\u2026';
    expect(plainChatSnippet(tail, []).snippet).toBe('see Launch copy\u2026');
  });
});
