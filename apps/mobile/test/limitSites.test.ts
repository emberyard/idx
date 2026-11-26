import { describe, expect, it } from '@jest/globals';
import { limitSiteOffenders } from '../../../packages/phone-core/test/limitSiteRules';

/*
 * IDX-1529: the iPhone app's twin of the renderer's limit guard. Every limit figure, "reached" state and reset on the iPhone comes from
 * `@idx/protocol/limit-view` through `@idx/phone-core` (usageView, chatLimitView, chatLimitGauge); a screen never formats one itself.
 */
declare const __dirname: string;
const { readdirSync, readFileSync, statSync } = require('node:fs') as { readdirSync(p: string): string[]; readFileSync(p: string, enc: 'utf8'): string; statSync(p: string): { isDirectory(): boolean } };
const { join, relative } = require('node:path') as { join(...p: string[]): string; relative(a: string, b: string): string };
const ROOT = join(__dirname, '../src');
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) return n === 'node_modules' ? [] : files(p);
  return /\.(ts|tsx)$/.test(n) && !/\.test\./.test(n) ? [p] : [];
});

describe('one limit view on the iPhone app (IDX-1529)', () => {
  it('no iPhone app file computes or formats a plan-limit figure on its own', () => {
    const offenders = files(ROOT).flatMap((f) => limitSiteOffenders(relative(ROOT, f), readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('the chat sheet, the Usage screen and the inbox read the shared view', () => {
    const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');
    expect(read('chat/SettingsSheet.tsx')).toMatch(/chatLimitView\(/);
    expect(read('chat/SettingsSheet.tsx')).not.toMatch(/provider === session\?\.kind/);
    expect(read('screens/InboxV2.tsx')).toMatch(/chatLimitGauge\(/);
    expect(read('screens/InboxV2.tsx')).not.toMatch(/near\[r\.session\.kind\]/);
  });
});
