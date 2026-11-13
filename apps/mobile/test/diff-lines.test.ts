import { describe, expect, it } from '@jest/globals';
import { numberLines, parseMarkdown, phoneLines } from '@idx/phone-core';

describe('phone diff lines', () => {
  it('keeps a deleted line that looks like a git header once the hunk has started', () => {
    const patch = ['diff --git a/n.md b/n.md', 'index 111..222', '--- a/n.md', '+++ b/n.md', '@@ -1 +1 @@', '--- keep me', '+++ added too'].join('\n');
    expect(phoneLines(patch).lines).toEqual(['@@ -1 +1 @@', '--- keep me', '+++ added too']);
  });

  it('still drops the git preamble and keeps a four-dash content line', () => {
    const patch = ['diff --git a/n.md b/n.md', '--- a/n.md', '+++ b/n.md', '@@ -1 +1 @@', '---- keep me'].join('\n');
    expect(phoneLines(patch).lines).toEqual(['@@ -1 +1 @@', '---- keep me']);
  });

  it('does not number a "no newline" marker', () => {
    const rows = numberLines(['@@ -1,2 +1,2 @@', ' keep', '\\ No newline at end of file', '+next']);
    expect(rows.map((r) => [r.kind, r.no])).toEqual([['hunk', null], ['ctx', 1], ['ctx', null], ['add', 2]]);
  });
});

describe('phone markdown urls', () => {
  it('keeps parentheses that are part of the url', () => {
    const hrefsOf = (src: string) => {
      const para = parseMarkdown(src)[0];
      return para && para.t === 'p' ? para.in.flatMap((p) => (p.t === 'url' ? [p.href] : [])) : [];
    };
    expect(hrefsOf('See https://en.wikipedia.org/wiki/Foo_(bar) now.')).toEqual(['https://en.wikipedia.org/wiki/Foo_(bar)']);
    expect(hrefsOf('See (https://example.com/a).')).toEqual(['https://example.com/a']);
    expect(hrefsOf('javascript:alert(1) is not a link')).toEqual([]);
  });
});
