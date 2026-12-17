import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { showBrowserHere } from './browserShow';

describe('IDX-1812: a chat using the browser stays in the background', () => {
  it('shows the Browser panel only for the project already in front', () => {
    expect(showBrowserHere('p1', 'p1')).toBe(true);
    expect(showBrowserHere('p2', 'p1')).toBe(false);
    expect(showBrowserHere(null, 'p1')).toBe(false);
    expect(showBrowserHere(undefined, 'p1')).toBe(false);
  });

  it('the browser-show signal never opens or switches a project', () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'App.tsx'), 'utf8');
    const at = src.indexOf('onBrowserShow(');
    expect(at).toBeGreaterThan(-1);
    const handler = src.slice(at, src.indexOf('});', at));
    expect(handler).toContain('showBrowserHere(');
    expect(handler).not.toMatch(/openProject\(/);
  });
});
