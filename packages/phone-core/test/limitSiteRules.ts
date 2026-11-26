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
  [/\busageLimitLabel\(|\bUSAGE_LIMIT_LABELS\b/, 'names a window from the old label table (use the limit view\'s name)'],
  [/['"`](Weekly limit|5-hour window|Current 5-hour window|This week|Weekly limit · \w+)['"`]/, 'spells a window name itself (use the limit view\'s name)'],
];

/** The offences in one file's text (comment lines and CSS widths are not figures). */
export function limitSiteOffenders(rel: string, source: string): string[] {
  const text = source.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l) && !/\bwidth:\s*`/.test(l)).join('\n');
  return LIMIT_SITE_RULES.filter(([re]) => re.test(text)).map(([, why]) => `${rel}: ${why}`);
}

/**
 * IDX-1534: the one plan-limit BAR. Only the shared LimitBar component of each phone app may draw a bar from a limit figure or pick a
 * limit colour; every other file passes the `limitBar` result to it. The allow-list names each exception and why.
 */
export const LIMIT_BAR_ALLOW: ReadonlyArray<[string, string]> = [
  ['apps/phone/src/kit/LimitBar.tsx', 'the web phone app\'s one limit bar (Meter, LimitRow)'],
  ['apps/mobile/src/kit/LimitBar.tsx', 'the iPhone app\'s one limit bar (Meter, LimitRow, limitTone)'],
];

export const LIMIT_BAR_RULES: ReadonlyArray<[RegExp, string]> = [
  [/\bwidth:\s*`\$\{[^}]*\b(left|percent|used|pct|percentUsed)\b[^}]*\}%`/, 'draws its own bar: a width from a limit share (use the shared LimitBar Meter / LimitRow)'],
  [/--meter-pct/, 'draws its own ring or steps from a limit share (use the shared LimitBar Meter)'],
  [/\b(near|reached|limited)\b[^\n]*\?[^\n]*\b(attn|danger)\b/, 'picks its own limit colour (use limitTone / the state attribute of the shared LimitBar)'],
  [/c\.(attn|danger)\b[^\n]*\b(near|reached|limited)\b|\b(near|reached|limited)\b[^\n]*c\.(attn|danger)\b/, 'picks its own limit colour (use limitTone)'],
  [/\.meter-(warn|limit)\b/, 'uses the limit colour classes outside the shared LimitBar'],
];

/** The bar offences of one file (the shared component of each app is allowed; comments are skipped). */
export function limitBarOffenders(rel: string, source: string): string[] {
  const norm = rel.replace(/\\/g, '/');
  if (LIMIT_BAR_ALLOW.some(([p]) => norm.endsWith(p) || norm.endsWith(p.replace(/^apps\/(phone|mobile)\//, '')))) return [];
  const text = source.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  return LIMIT_BAR_RULES.filter(([re]) => re.test(text)).map(([, why]) => `${norm}: ${why}`);
}
