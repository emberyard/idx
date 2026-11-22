import { describe, expect, it } from 'vitest';
import { fileUrlPath, findLinksInText, wholeSpanPath } from './linkDetect';

const SB = '/Users/rahulsoni/Library/Application Support/IDX/sandboxes/2026-10-26-sandbox-r6v6rz';
const vals = (t: string, mode: 'prose' | 'code' = 'prose') => findLinksInText(t, mode).map((h) => `${h.kind}:${h.value}`);

describe('IDX-634 link detector: every form from the Grok chat', () => {
  it('(a) a file:// URL with %20 becomes the decoded path', () => {
    const t = `file:///Users/rahulsoni/Library/Application%20Support/IDX/sandboxes/2026-10-26-sandbox-r6v6rz/design-bench/skill-test-2/grok.html`;
    expect(vals(t, 'code')).toEqual([`file:${SB}/design-bench/skill-test-2/grok.html`]);
    expect(fileUrlPath('file://remote.host/a.html')).toBeNull();
  });

  it('(b) each line of a code block is checked on its own', () => {
    const block = [`file://${SB.replace(/ /g, '%20')}/a/grok.html`, `file://${SB.replace(/ /g, '%20')}/a/gemini.html`];
    expect(block.flatMap((l) => vals(l, 'code'))).toEqual([`file:${SB}/a/grok.html`, `file:${SB}/a/gemini.html`]);
  });

  it('(c) relative paths in code: with an extension, or a folder path', () => {
    expect(vals('design-bench/skill-test-2/grok.html', 'code')).toEqual(['file:design-bench/skill-test-2/grok.html']);
    expect(vals('design-bench/skill-test-2', 'code')).toEqual(['file:design-bench/skill-test-2']);
    expect(vals('index.ts', 'code')).toEqual(['file:index.ts']);
    expect(vals('./src/app.ts:12:5', 'code')).toEqual(['file:./src/app.ts:12:5']);
  });

  it('(d) absolute paths with spaces in folder names, in prose and code', () => {
    expect(vals(`Open ${SB}/design-bench/grok.html now.`)).toEqual([`file:${SB}/design-bench/grok.html`]);
    expect(wholeSpanPath(`${SB}/design-bench/my page.html`)).toBe(`${SB}/design-bench/my page.html`);
    expect(wholeSpanPath(`  ${SB}/x.html:12 `)).toBe(`${SB}/x.html:12`);
  });

  it('~ paths, %20 paths and :line suffixes', () => {
    expect(vals('see ~/Desktop/report.html')).toEqual(['file:~/Desktop/report.html']);
    expect(vals('/Users/r/Application%20Support/x.html')).toEqual(['file:/Users/r/Application Support/x.html']);
    expect(vals('at /a/src/b.ts:12:5, then')).toEqual(['file:/a/src/b.ts:12:5']);
  });

  it('trailing punctuation belongs to the sentence', () => {
    expect(vals('Wrote /tmp/x/a.md.')).toEqual(['file:/tmp/x/a.md']);
    expect(vals('(see /tmp/x/a.md)')).toEqual(['file:/tmp/x/a.md']);
    expect(vals('Docs: https://example.com/a_(b). Next')).toEqual(['web:https://example.com/a_(b)']);
    expect(vals('(https://example.com/a), and')).toEqual(['web:https://example.com/a']);
    expect(vals('"design/a.html",')).toEqual(['file:design/a.html']);
  });

  it('web URLs in code and prose; never a path inside a URL', () => {
    expect(vals('curl https://api.example.com/v1/items.json', 'code')).toEqual(['web:https://api.example.com/v1/items.json']);
  });

  it('absolute folders without an extension need two names (a slash command is not a path)', () => {
    expect(vals('/approve it')).toEqual([]);
    expect(vals('in /Users/rahul/code')).toEqual(['file:/Users/rahul/code']);
    expect(vals('folder /tmp/out/')).toEqual(['file:/tmp/out/']);
  });

  it('prose stays conservative: no bare names without a look-at extension, no numbers or fractions', () => {
    expect(vals('index.ts and card.png and 1/2 and 3.14 and and/or')).toEqual(['file:card.png']);
    expect(vals('src/app.ts and docs/spec.md')).toEqual(['file:src/app.ts', 'file:docs/spec.md']);
    expect(vals('2026-10-27/12', 'code')).toEqual([]);
  });

  it('hidden folders and files', () => {
    expect(vals('~/.config/idx/settings.json')).toEqual(['file:~/.config/idx/settings.json']);
  });

  it('a whole span that is not a path is not one', () => {
    expect(wholeSpanPath('npm run build')).toBeNull();
    expect(wholeSpanPath('/approve')).toBeNull();
    expect(wholeSpanPath('/a / b')).toBeNull();
  });
});

describe('IDX-1331: a path that ends a clause is not joined to the next word', () => {
  it('"/a/b/shot.png, src/sync.ts" is two paths, and a folder name with a space still reads as one', () => {
    expect(findLinksInText('See /Users/sam/reports/shot.png, src/sync.ts and more').map((h) => h.value)).toEqual(['/Users/sam/reports/shot.png', 'src/sync.ts']);
    expect(findLinksInText('/Users/sam/reports/a.png; /Users/sam/reports/b.png').map((h) => h.value)).toEqual(['/Users/sam/reports/a.png', '/Users/sam/reports/b.png']);
    expect(findLinksInText('Open /Users/sam/Library/Application Support/App/page.html now').map((h) => h.value)).toEqual(['/Users/sam/Library/Application Support/App/page.html']);
  });
});
