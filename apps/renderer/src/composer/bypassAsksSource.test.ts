import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BYPASS_ASKS_NONE } from '@idx/protocol/config-bypass';

const ROOT = join(import.meta.dirname, '../../../..');
const DIRS = ['apps/renderer/src', 'apps/phone/src', 'apps/mobile/src'];
const BANNED = [
  'Asks only before publishing',
  'except publishing, spending',
  'Runs everything except publishing',
  BYPASS_ASKS_NONE,
];

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(path);
  }
  return out;
}

describe('Bypass descriptions come from bypassAsksSentence', () => {
  it('no renderer or phone source hard-codes a Bypass ask sentence', () => {
    const hits: string[] = [];
    for (const dir of DIRS) {
      for (const file of files(join(ROOT, dir))) {
        const text = readFileSync(file, 'utf8');
        for (const phrase of BANNED) {
          if (text.includes(phrase)) hits.push(`${file}: ${phrase}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });
});
