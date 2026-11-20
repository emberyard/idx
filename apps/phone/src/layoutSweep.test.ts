import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'styles.css'), 'utf8');

describe('IDX-1232 layout roots', () => {
  it('gives the message box its own row so a narrow phone cannot crush it to one letter', () => {
    // The tools (model, mode, Stop, Send) sit on their own row under the field, so the field keeps the full width.
    expect(css).toMatch(/\.composer \.composer-row textarea \{[^}]*width: 100%[^}]*min-width: min\(100%, 160px\)/);
    expect(css).toMatch(/\.composer-row:has\(\.composer-tools\) \{[^}]*flex-direction: column/);
    expect(css).toMatch(/\.composer-tools \{[^}]*flex-wrap: wrap/);
  });

  it('wraps ship actions onto their own rows when the screen is narrow, never squeezing a label', () => {
    expect(css).toMatch(/\.ship-actions \{ display: flex; flex-wrap: wrap;/);
    expect(css).toMatch(/\.ship-actions \.btn \{[^}]*flex: 1 1 calc\(var\(--s\) \* 36\)[^}]*min-width: 0/);
  });

  it('lets a screen title wrap instead of an ellipsis', () => {
    expect(css).toMatch(/\.bar-title h1 \{[^}]*-webkit-line-clamp: 2/);
    expect(css).not.toMatch(/\.bar-title h1 \{[^}]*text-overflow: ellipsis/);
  });

  it('keeps a gap between tab labels and between a Mac card title and its line', () => {
    expect(css).toMatch(/\.tabbar-row \{[^}]*gap: var\(--s\)/);
    expect(css).toMatch(/\.mac-card-head \.row-main \{ gap: var\(--s\); \}/);
  });

  it('keeps Copy inside the card and wraps a crowded Mac card action onto its own row', () => {
    expect(css).not.toMatch(/\.link-btn \{[^}]*margin-right:\s*calc\(var\(--s\) \* -1\)/);
    expect(css).toMatch(/\.mac-card-head \{[^}]*flex-wrap:\s*wrap/);
  });

  it('lets a changed-file path wrap instead of painting on top of the next word', () => {
    expect(css).toMatch(/\.diff-path \{[^}]*display:\s*flex;\s*flex-wrap:\s*wrap;\s*gap:\s*0 var\(--s\)/);
  });

  it('hides a closed disclosure even when its summary is a flex row', () => {
    expect(css).toMatch(/details:not\(\[open\]\) > :not\(summary\) \{ display: none; \}/);
  });

  it('keeps a wrapped Mac card action inside the card head', () => {
    expect(css).toMatch(/\.mac-card-head \.btn \{[^}]*max-width: 100%/);
  });
});
