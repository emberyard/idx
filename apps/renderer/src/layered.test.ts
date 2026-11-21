import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Design v4 (DESIGN-V4 §3): a line marks a control boundary only. Answer tables, code wells and Details sections are separated by a surface
 * step or by space, never by an outline; a regression here brings back "boxes in boxes". Rows and table rows use the quiet `separator`.
 */
const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const lineOf = (text: string, marker: string) => text.split('\n').find((l) => l.includes(marker)) ?? '';

describe('a thread card never collapses to its borders', () => {
  it('the card utility does not shrink in the thread column (a squeezed recap card drew a bright 2 px bar above the message box)', () => {
    const css = src('./styles.css');
    const block = css.slice(css.indexOf('@utility transcript-card'), css.indexOf('}', css.indexOf('@utility transcript-card')));
    expect(block).toContain('flex-shrink: 0');
  });
});

describe('one border per edge (design v4)', () => {
  it('an answer table has no outer box', () => {
    expect(lineOf(src('./chat/Markdown.tsx'), 'data-table')).not.toMatch(/\bborder(-border)?\b/);
  });
  it('a code well has no outline (it is recessed below the sheet)', () => {
    expect(lineOf(src('./chat/CodeBlock.tsx'), 'data-testid="code-block"')).not.toMatch(/border-well-border/);
    expect(lineOf(src('./chat/StreamingMarkdown.tsx'), 'data-testid="code-block-streaming"')).not.toMatch(/border-well-border/);
  });
  it('Details sections are split by space, not a rule', () => {
    expect(lineOf(src('./info/ChatInfoView.tsx'), 'data-info-section={id}')).not.toMatch(/border-b/);
  });
  it('the sheet layer is in the stylesheet: desk, sheet, gutter, lifted secondary ink on selected rows', () => {
    const css = src('./styles.css');
    for (const rule of ['[data-desk] [data-sheet]', '--idx-shadow-sheet', '--idx-muted-selected', '[data-chat-column][data-focused]']) expect(css).toContain(rule);
  });
});
