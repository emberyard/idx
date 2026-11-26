/**
 * IDX-1529: the patterns that mean "this file works out a plan-limit figure itself" (the renderer's `usage/limitSites.test.ts` rules plus
 * the two the phone had: "reached" from a percentage and a limit time in the device's locale clock). Shared by the guards of both phone apps.
 */
export const LIMIT_SITE_RULES: ReadonlyArray<[RegExp, string]> = [
  [/\b100\s*-\s*[\w.!?()]*(percent|used|pct|Used|Percent)/, 'works out "left" from "used" (use limitLeft)'],
  [/(fullPercent|usage\.percent)\s*-\s/, 'works out "left" from "used" (use limitLeft)'],
  [/\$\{[^}]*\b(w|m|top|best|lead|win|window|account|a|l)\.(percent|used|percentUsed|left)\b[^}]*\}%/, 'prints a limit percent with its own template (use limitFigureText / limitPercentText)'],
  [/\$\{left\}% left/, 'prints a limit percent with its own template (use limitFigureText)'],
  [/\}%\s+(used|left)\b/, 'writes the direction word of a limit itself (the one direction is LIMIT_VIEW.direction; use limitFigureText / limitPercentText)'],
  [/limits\.resetsIn|function resetsIn\(/, 'keeps its own reset formatter (use limitResetText)'],
  [/\bpercent\s*>=\s*(100|ACCOUNTS\.usage\.percent)\b/, 'decides "reached" from a percentage (use the view\'s reached / state)'],
  [/toLocale(Time|Date)String[\s\S]{0,300}LIMIT_CARD\.copy/, 'formats a limit time in the locale clock (use limitClockText)'],
];

/** The offences in one file's text (comment lines and CSS widths are not figures). */
export function limitSiteOffenders(rel: string, source: string): string[] {
  const text = source.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l) && !/\bwidth:\s*`/.test(l)).join('\n');
  return LIMIT_SITE_RULES.filter(([re]) => re.test(text)).map(([, why]) => `${rel}: ${why}`);
}
