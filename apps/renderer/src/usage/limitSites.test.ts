import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * A plan limit's figure, its direction and its reset are decided in `@idx/protocol/limit-view` and nowhere else. This reads the renderer
 * source and fails when a file works out "left" from "used", prints a limit percent with its own template, or keeps its own reset
 * formatter: that is how a sentence came to say "79% used" under a bar that said "19% left".
 */
const ROOT = join(__dirname, '..');

const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) return n === 'node_modules' ? [] : files(p);
  return /\.(ts|tsx)$/.test(n) && !/\.test\./.test(n) ? [p] : [];
});

/** Files that match a pattern for a reason that is not a plan-limit figure (each with why). */
const NOT_A_LIMIT: Record<string, string> = {
  'chat/BackgroundWork.tsx': 'a background job progress meter, not a plan limit',
  'usage/PaceMeter.tsx': 'the even-pace tick position (a CSS left offset), not a figure',
  'composer/ChatSettings.tsx': 'the context window meter, not a plan limit',
  'chat/ChatStatus.tsx': 'the context window meter, not a plan limit',
};

const SELF_FORMAT: ReadonlyArray<[RegExp, string]> = [
  [/\b100\s*-\s*[\w.!?()]*(percent|used|pct|Used|Percent)/, 'works out "left" from "used" (use limitLeft)'],
  [/(fullPercent|usage\.percent)\s*-\s/, 'works out "left" from "used" (use limitLeft)'],
  [/\$\{[^}]*\b(w|lead|top|win|window|account|a|l)\.(percent|used|percentUsed)\b[^}]*\}%/, 'prints a limit percent with its own template (use limitFigureText / limitPercentText)'],
  [/\}%\s+(used|left)\b/, 'writes the direction word of a limit itself (the one direction is LIMIT_VIEW.direction; use limitFigureText / limitPercentText)'],
  [/limits\.resetsIn|function resetsIn\(/, 'keeps its own reset formatter (use limitResetText via resetText)'],
];

describe('one limit view', () => {
  it('no renderer file computes or formats a plan-limit figure on its own', () => {
    const offenders: string[] = [];
    for (const f of files(ROOT)) {
      const rel = relative(ROOT, f);
      if (rel in NOT_A_LIMIT || rel === 'config.ts') continue;
      const text = readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
      for (const [re, why] of SELF_FORMAT) if (re.test(text)) offenders.push(`${rel}: ${why}`);
    }
    expect(offenders, 'route the figure through @idx/protocol/limit-view, or add the file to NOT_A_LIMIT with the reason').toEqual([]);
  });

  it('every allow-listed file still exists (the list cannot rot into a loophole)', () => {
    for (const rel of Object.keys(NOT_A_LIMIT)) expect(() => statSync(join(ROOT, rel))).not.toThrow();
  });

  it('the Details limits row reads the one view and never the words of a kept notice with a figure in them', () => {
    const text = readFileSync(join(ROOT, 'info/ChatInfoView.tsx'), 'utf8');
    expect(text).toMatch(/limitView\(/);
    expect(text).toMatch(/limitSentence\(/);
    expect(text).not.toMatch(/bindingWindow/);
  });
});
