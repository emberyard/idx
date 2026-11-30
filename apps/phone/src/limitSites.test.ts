import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIMIT_BAR_ALLOW, LIMIT_BAR_RULES, LIMIT_SITE_RULES, limitBarOffenders, limitSiteOffenders } from '../../../packages/phone-core/test/limitSiteRules';

/*
 * IDX-1529: the phone's twin of `apps/renderer/src/usage/limitSites.test.ts`. A plan limit's figure, direction, "reached" state and reset
 * are decided in `@idx/protocol/limit-view` (through `@idx/phone-core` usage) and nowhere else. This reads the web phone app and
 * phone-core source and fails when a file works them out itself.
 */
const ROOTS = [join(__dirname), join(__dirname, '../../../packages/phone-core/src')];
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) return n === 'node_modules' ? [] : files(p);
  return /\.(ts|tsx)$/.test(n) && !/\.test\./.test(n) ? [p] : [];
});

describe('one limit view on the web phone app (IDX-1529)', () => {
  it('no web phone or phone-core file computes or formats a plan-limit figure on its own', () => {
    const offenders = ROOTS.flatMap((root) => files(root).flatMap((f) => limitSiteOffenders(relative(join(__dirname, '../../..'), f), readFileSync(f, 'utf8'))));
    expect(offenders, 'route the figure through @idx/phone-core usage (limit-view)').toEqual([]);
  });

  it('no web phone file draws its own limit bar or picks its own limit colour (IDX-1534)', () => {
    const offenders = ROOTS.flatMap((root) => files(root).flatMap((f) => limitBarOffenders(relative(join(__dirname, '../../..'), f), readFileSync(f, 'utf8'))));
    expect(offenders, 'draw it with the shared LimitBar (kit/LimitBar.tsx) from a limitBar() result').toEqual([]);
    expect(LIMIT_BAR_ALLOW.every(([, why]) => why.length > 10)).toBe(true);
  });

  it('the bar rules catch a hand-drawn bar and a hand-picked colour', () => {
    expect(limitBarOffenders('apps/phone/src/screens/X.tsx', 'return <i style={{ width: `${m.percent}%` }} />;')).toHaveLength(1);
    expect(limitBarOffenders('apps/phone/src/screens/X.tsx', "const c = m.reached ? 'var(--idx-danger)' : m.near ? 'var(--idx-attn)' : '';")).toHaveLength(1);
    expect(limitBarOffenders('apps/phone/src/kit/LimitBar.tsx', 'style={{ width: `${bar.left}%` }}')).toEqual([]);
    expect(LIMIT_BAR_RULES.length).toBeGreaterThan(3);
  });

  it('the rules catch the old phone code (a percent template, "reached" from 100%, its own reset)', () => {
    expect(limitSiteOffenders('x.tsx', 'const v = `${w.percent}%`;')).toHaveLength(1);
    expect(limitSiteOffenders('x.tsx', 'const reached = m.reached || m.percent >= 100;')).toHaveLength(1);
    expect(limitSiteOffenders('x.tsx', "<T>{`${left}% left`}</T>")).toHaveLength(2);
    expect(limitSiteOffenders('x.tsx', 'const time = d.toLocaleTimeString([], {}); return LIMIT_CARD.copy.waiting(n, time);')).toHaveLength(1);
    expect(limitSiteOffenders('x.tsx', "style={{ width: `${w.left}%` }}")).toEqual([]);
    expect(LIMIT_SITE_RULES.length).toBeGreaterThan(4);
  });
});
