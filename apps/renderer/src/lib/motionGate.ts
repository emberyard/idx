import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * ticket 1194: every timed transition or animation in the desktop renderer names a motion token and is gated by
 * `prefers-reduced-motion`. A literal duration (`150ms`, `duration-150`, `duration: 200`) fails. So does a timed
 * line that nothing turns off when the person asks for less motion.
 *
 * A line is gated when any of these hold:
 * - it says `motion-reduce:`, `motion-safe:`, or `prefers-reduced-motion`
 * - it sits in a `prefers-reduced-motion` block, or its CSS selector is named in one
 * - it is inside an `@utility` whose body contains that media query
 * - it uses a known utility (`transition-quick`, `stream-in`, …) or an `animate-*` class (not `animate-[…]`)
 * - it is a WAAPI `.animate(` or `style.transition` assignment in a file that itself checks `prefers-reduced-motion`
 * `transition: none` and `animation: none` are the reduced form. `--animate-*` custom properties are token definitions:
 * a literal duration there fails, and the variable override in styles.css is the gate (checked beside this scan).
 */

export interface MotionHit {
  file: string;
  line: number;
  reason: 'literal-duration' | 'missing-gate' | 'literal-easing';
  text: string;
}

/** Utilities whose definitions in styles.css nest a reduced-motion query. Usage of the name counts as gated. */
export const KNOWN_MOTION_UTILITIES = [
  'transition-quick',
  'transition-base',
  'stream-in',
  'rail-in',
  'row-leave',
  'arming-bar',
  'attn-flash',
  'tab-in',
  'hold-fill',
  'hold-release',
  'stream-caret',
  'stream-caret-out',
] as const;

const MOTION = /(?:^|[^\w-])(?:(?:transition|animation)(?:-duration|-timing-function|-name)?\s*:|transition-(?!none\b|property\b)[\w[\]().-]+|animate-\[[^\]]*\]|animate-(?!\[)[\w-]+|duration-\([^)]*\)|\.animate\s*\(|\.style\.transition\s*=|--animate-)/g;

export interface CssGates {
  /** `@utility` name → its body contains a reduced-motion query. */
  utilities: Map<string, boolean>;
  /** Selectors that appear as rules inside a reduced-motion block. */
  reduceSelectors: Set<string>;
}

interface Frame {
  kind: 'reduce' | 'utility' | 'rule' | 'other';
  utility: string | null;
  selectors: string[];
  start: number;
}

interface Mark { at: number; inReduce: boolean; utility: string | null; selectors: string[] }

function splitSelectors(header: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of header) {
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts.map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
}

/** Comments become spaces so line numbers and indexes stay put. A `//` after `:` is a URL, not a comment. */
export function stripComments(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const prev = i > 0 ? source[i - 1] : '';
    if (source.startsWith('/*', i)) {
      const end = source.indexOf('*/', i + 2);
      const stop = end < 0 ? source.length : end + 2;
      out += source.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
      continue;
    }
    if (source.startsWith('//', i) && prev !== ':') {
      const end = source.indexOf('\n', i);
      const stop = end < 0 ? source.length : end;
      out += ' '.repeat(stop - i);
      i = stop;
      continue;
    }
    out += source[i];
    i++;
  }
  return out;
}

/** Read `@utility` gates and the selectors named inside `prefers-reduced-motion` blocks. */
export function parseCssGates(source: string): CssGates & { marks: Mark[] } {
  source = stripComments(source);
  const utilities = new Map<string, boolean>();
  const reduceSelectors = new Set<string>();
  const marks: Mark[] = [];
  const stack: Frame[] = [];
  let header = '';
  let quote: "'" | '"' | '`' | null = null;

  const ctx = (): Mark => {
    let inReduce = false;
    let utility: string | null = null;
    let selectors: string[] = [];
    for (const f of stack) {
      if (f.kind === 'reduce') inReduce = true;
      if (f.kind === 'utility' && f.utility) utility = f.utility;
      if (f.kind === 'rule') selectors = f.selectors;
    }
    return { at: 0, inReduce, utility, selectors };
  };

  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (quote) {
      header += ch;
      if (ch === '\\') {
        const next = source[i + 1];
        if (next !== undefined) { header += next; i++; }
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; header += ch; continue; }
    if (ch === '{') {
      const h = header.trim().replace(/\s+/g, ' ');
      header = '';
      const util = /^@utility\s+([\w-]+)/.exec(h);
      let frame: Frame;
      if (/^@media\b/.test(h) && h.includes('prefers-reduced-motion')) frame = { kind: 'reduce', utility: null, selectors: [], start: i };
      else if (util) frame = { kind: 'utility', utility: util[1]!, selectors: [], start: i };
      else if (h.startsWith('@')) frame = { kind: 'other', utility: null, selectors: [], start: i };
      else {
        const selectors = splitSelectors(h);
        frame = { kind: 'rule', utility: null, selectors, start: i };
        if (stack.some((f) => f.kind === 'reduce')) for (const s of selectors) reduceSelectors.add(s);
      }
      stack.push(frame);
      marks.push({ ...ctx(), at: i });
      continue;
    }
    if (ch === '}') {
      const frame = stack.pop();
      if (frame?.kind === 'utility' && frame.utility) utilities.set(frame.utility, source.slice(frame.start, i).includes('prefers-reduced-motion'));
      header = '';
      marks.push({ ...ctx(), at: i });
      continue;
    }
    if (ch === ';') header = '';
    else header += ch;
  }
  return { utilities, reduceSelectors, marks };
}

function contextAt(marks: Mark[], index: number): { inReduce: boolean; utility: string | null; selectors: string[] } {
  let found: Mark | null = null;
  for (const m of marks) {
    if (m.at <= index) found = m;
    else break;
  }
  return found ?? { inReduce: false, utility: null, selectors: [] };
}

function hasLiteralDuration(line: string): boolean {
  const bare = line.replace(/var\([^)]*\)/g, '');
  if (/(?<![\w.-])\d*\.?\d+ms\b/.test(bare)) return true;
  if (/(?<![\w.-])\d*\.?\d+s\b/.test(bare) && /(?:transition|animation|duration|animate)/.test(bare)) return true;
  if (/duration-\d/.test(bare)) return true;
  if (/duration\s*:\s*\d/.test(bare)) return true;
  return false;
}

/**
 * ticket 1259: a curve is a token too. A literal `cubic-bezier(`/`steps(`, a CSS keyword curve in a transition or animation
 * (`ease`, `ease-in-out`, …) or a Tailwind default easing class (`ease-out`, `ease-in-out`, …) fails. `linear` stays allowed
 * (a hold fill, a loader turn). `var(--ease-*)` and `ease-(--ease-*)` are the token forms.
 */
export function hasLiteralEasing(line: string): boolean {
  const bare = line.replace(/var\([^)]*\)/g, '').replace(/ease-\(--[\w-]+\)/g, '').replace(/--ease-[\w-]+/g, '');
  if (/cubic-bezier\(|(?<![\w.-])steps\(/.test(bare)) return true;
  if (/(?:^|[^\w-])(?:transition|animation)(?:-timing-function)?\s*:[^;]*(?<![\w-])ease(?:-in|-out|-in-out)?(?![\w-])/.test(bare)) return true;
  if (/(?:^|[\s"'`:])ease-(?:in|out|in-out)(?![\w-])/.test(bare)) return true;
  return false;
}

function hasToken(line: string): boolean {
  return /var\(\s*--idx-motion-|--idx-motion-|--ease-|motion\.(?:instant|quick|fast|base|slow|exit|attention|stream)|ease\.(?:standard|enter|exit|out|in|drawer)/.test(line);
}

function hasKnownUtility(line: string): boolean {
  return KNOWN_MOTION_UTILITIES.some((name) => new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(line));
}

/** Drop the reduced form so a line that is only `transition: none` is not a timed transition. */
function stripNone(line: string): string {
  return line
    .replace(/\.style\.transition\s*=\s*(['"`])\s*(?:none)?\s*\1/g, '')
    .replace(/(?:transition|animation)\s*:\s*none\b[^;]*/g, '')
    .replace(/(?:transition|animate)-none\b/g, '');
}

function isCustomPropertyOnly(line: string): boolean {
  return /--animate-/.test(line)
    && !/(?:^|[^\w-])(?:transition|animation)(?:-duration|-timing-function|-name)?\s*:/.test(line)
    && !/animate-\[/.test(line)
    && !/\.animate\s*\(/.test(line)
    && !/\.style\.transition\s*=/.test(line);
}

function timed(line: string): boolean {
  MOTION.lastIndex = 0;
  return MOTION.test(line);
}

/**
 * Hits in one source file. `file` is a label (a path, or `scratch`). CSS selector coverage runs only for `.css`.
 */
export function motionHits(source: string, file = 'scratch'): MotionHit[] {
  const stripped = stripComments(source);
  const css = file.endsWith('.css');
  const parsed = css ? parseCssGates(stripped) : null;
  const fileHasReduce = stripped.includes('prefers-reduced-motion');
  const lines = stripped.split('\n');
  const hits: MotionHit[] = [];
  let offset = 0;
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n] ?? '';
    const start = offset;
    offset += line.length + 1;
    if (hasLiteralEasing(line) && !(timed(line) && hasLiteralDuration(line))) {
      hits.push({ file, line: n + 1, reason: 'literal-easing', text: line.trim().slice(0, 100) });
      continue;
    }
    if (!timed(line)) continue;
    if (hasLiteralDuration(line)) {
      hits.push({ file, line: n + 1, reason: 'literal-duration', text: line.trim().slice(0, 100) });
      continue;
    }
    if (isCustomPropertyOnly(line)) continue;
    if (!timed(stripNone(line))) continue;
    MOTION.lastIndex = 0;
    const found = MOTION.exec(line);
    const ctx = parsed ? contextAt(parsed.marks, start + (found?.index ?? 0)) : { inReduce: false, utility: null, selectors: [] };
    const utilityGated = ctx.utility !== null && parsed?.utilities.get(ctx.utility) === true;
    const covered = ctx.selectors.length > 0 && ctx.selectors.every((s) => parsed?.reduceSelectors.has(s));
    const lineGate = /motion-reduce:|motion-safe:|prefers-reduced-motion/.test(line);
    const animateClass = /animate-(?!\[)/.test(line) && !/animate-\[/.test(line);
    const arbitrary = /animate-\[/.test(line);
    const scriptMotion = /\.animate\s*\(|\.style\.transition\s*=/.test(line);
    let gated = lineGate || ctx.inReduce || utilityGated || covered || hasKnownUtility(line) || animateClass;
    if (arbitrary) gated = lineGate || (hasToken(line) && fileHasReduce);
    if (scriptMotion) gated = !hasLiteralDuration(line) && fileHasReduce;
    if (!gated) hits.push({ file, line: n + 1, reason: 'missing-gate', text: line.trim().slice(0, 100) });
  }
  return hits;
}

function* walk(dir: string): Generator<string> {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(tsx?|css)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !/\.d\.ts$/.test(name)) yield p;
  }
}

/** Scan the desktop renderer and the lab stories. Tests are skipped (they pin sample durations). */
export function scanRendererMotion(repoRoot: string): MotionHit[] {
  const hits: MotionHit[] = [];
  for (const dir of [join(repoRoot, 'apps/renderer/src'), join(repoRoot, 'apps/renderer/lab')]) {
    for (const file of walk(dir)) hits.push(...motionHits(readFileSync(file, 'utf8'), relative(repoRoot, file)));
  }
  return hits;
}
