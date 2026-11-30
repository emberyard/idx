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

/**
 * One limit bar: every plan-limit bar and limit colour is drawn by `ui/Meter.tsx` (`LimitMeter`, `LimitRow`, `limitTextTone`,
 * `limitDotTone`) from `limitBar` (fill = what is LEFT; ink, amber, red). A file that draws its own limit bar, uses the generic Meter for a
 * limit, or picks a limit colour itself fails here.
 */
const BAR_HOME = 'ui/Meter.tsx';
const OWN_BAR: ReadonlyArray<[RegExp, string]> = [
  [/<Meter\b[^>]*label=\{`[^`]*usage`/, 'draws a plan limit with the generic Meter (use LimitMeter / LimitRow)'],
  [/<PaceMeter\b/, 'draws a plan limit with the old used-fill bar (use WindowMeter / LimitRow)'],
  [/width:\s*`\$\{[^}]*\b(left|used|percentUsed|(?:w|win|lead|top|window)\.percent)\b/, 'sets a bar width from a limit figure itself (use LimitMeter)'],
];
/** A line that names a limit and picks a status colour itself (the colour of a limit comes only from `limitTextTone` / `limitDotTone`). */
const OWN_COLOUR = /(\blimit|\bpercent\b|\breached\b|usage)[^\n]*\b(bg-attn|bg-danger|text-attn-text|text-danger-text)\b|\b(bg-attn|bg-danger|text-attn-text|text-danger-text)\b[^\n]*(\blimit|\bpercent\b|\breached\b)/i;
/** Files whose limit-looking colour is not a plan limit (each with why). */
const NOT_A_LIMIT_COLOUR: Record<string, string> = {
  'ui/Meter.tsx': 'the one home of limit colours',
  'chat/BackgroundWork.tsx': 'a background job progress meter',
};

/**
 * One window name: a window is named only by the limit view (`limitWindowName`, `limitWindowShort`, `limitWindowIdentity`, or
 * `windowInfo` in accounts/meta.ts, which reads it). A surface that reads the older label table for words, or spells a window's name
 * itself, fails here: that is how Activity said "Weekly limit · Fable" beside Details' "Fable this week".
 */
const NAME_HOME = 'accounts/meta.ts';
const OWN_NAME: ReadonlyArray<[RegExp, string]> = [
  [/usageLimitLabel\([^)]*\)\s*\.\s*(label|short|tooltip|applies)\b/, 'reads a window name from usageLimitLabel (use limitWindowName / windowInfo)'],
  [/\b(const|let)\s+\w+\s*=\s*usageLimitLabel\(/, 'keeps a usageLimitLabel result (its words are not the one name; use limitWindowIdentity)'],
  [/\bUSAGE_LIMIT_LABELS\b/, 'spells window names from the old label table (use limitWindowName)'],
  [/['"`](Weekly limit|5-hour window|Current 5-hour window|This week|Weekly limit · \w+)['"`]/, 'spells a window name itself (use limitWindowName)'],
];

describe('one limit view', () => {
  it('every limit bar and limit colour comes from the one LimitMeter (fill = what is left)', () => {
    const offenders: string[] = [];
    for (const f of files(ROOT)) {
      const rel = relative(ROOT, f);
      if (rel === BAR_HOME || rel === 'config.ts') continue;
      const lines = readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l));
      const text = lines.join('\n');
      for (const [re, why] of OWN_BAR) if (re.test(text)) offenders.push(`${rel}: ${why}`);
      // A limit file: it reads the one limit view or the account windows.
      const limitFile = /@idx\/protocol\/limit-view|\/stripModel'|\/limitsModel'|limitView\(|windowBar\(/.test(text);
      if (limitFile && !(rel in NOT_A_LIMIT_COLOUR) && lines.some((l) => OWN_COLOUR.test(l))) offenders.push(`${rel}: picks a limit colour itself (use limitTextTone / limitDotTone)`);
    }
    expect(offenders, 'draw limits with LimitMeter / LimitRow from ui/Meter.tsx').toEqual([]);
  });

  it('every window is named by the limit view, never by a surface', () => {
    const offenders: string[] = [];
    for (const f of files(ROOT)) {
      const rel = relative(ROOT, f);
      if (rel === NAME_HOME || rel === 'config.ts') continue;
      const text = readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
      for (const [re, why] of OWN_NAME) if (re.test(text)) offenders.push(`${rel}: ${why}`);
    }
    expect(offenders, 'name windows through @idx/protocol/limit-view').toEqual([]);
  });

  it('every allow-listed colour file still exists', () => {
    for (const rel of Object.keys(NOT_A_LIMIT_COLOUR)) expect(() => statSync(join(ROOT, rel))).not.toThrow();
  });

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
    expect(text).toMatch(/limitBarOf\(/);
    expect(text).toMatch(/<LimitRow\b/);
    expect(text).not.toMatch(/bindingWindow/);
  });
});
