import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = __dirname;
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) && !/\.test\./.test(n) ? [p] : [];
  });
}

describe('one phone disclosure', () => {
  it('defines Disclosure once in the kit', () => {
    const defs = files(join(SRC, 'kit')).filter((f) => /export function Disclosure\b/.test(readFileSync(f, 'utf8')));
    expect(defs).toHaveLength(1);
  });
  it('uses no raw details element anywhere in the phone app', () => {
    const raw = files(SRC).filter((f) => /<details[\s>]/.test(readFileSync(f, 'utf8')));
    expect(raw).toEqual([]);
  });
  it('fades the top of the thread only after it has scrolled', () => {
    const css = readFileSync(join(SRC, 'styles.css'), 'utf8');
    expect(css).toMatch(/\.thread\[data-scrolled\]\s*\{[^}]*mask-image/);
    expect(css).not.toMatch(/\.thread\s*\{[^}]*mask-image/);
  });
});
