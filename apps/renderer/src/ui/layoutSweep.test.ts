import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(join(here, name), 'utf8');

describe('IDX-1232 spacing at the component root', () => {
  it('keeps a title and its second line at least one spacing step apart', () => {
    expect(read('Row.tsx')).toMatch(/flex min-w-0 flex-1 flex-col gap-1/);
    expect(read('Notice.tsx')).toMatch(/flex min-w-0 flex-1 flex-col gap-1/);
  });

  it('separates segments by one spacing step', () => {
    expect(read('Segmented.tsx')).toMatch(/items-center gap-1 overflow-x-auto/);
    expect(read('Segmented.tsx')).not.toMatch(/gap-0\.5 overflow-x-auto/);
  });
});
