import { judgeRun, type CheckState, type ShellRun } from './check-runs.js';
import { plainChatText } from './config-chat-links.js';
import { PHONE_REMOTE } from './config.js';
import { hideSecrets } from './secret-mask.js';

const S = PHONE_REMOTE.results.spoken;
const ABBREV = new Set(S.abbreviations);

/**
 * Markdown to plain sentences: code blocks, tables, headings, rules, pictures, HTML and bare links go; link text, inline code text,
 * emphasis text and list items stay (each list item is its own sentence). Pure.
 */
export function plainText(markdown: string): string {
  // IDX-1884: a named chat is its name (with the id written after its link gone too), before links are reduced to their words.
  const noBlocks = plainChatText(hideSecrets(markdown)).replace(/(^|\n)\s*(```|~~~)[\s\S]*?(\n\s*\2[^\n]*|$)/g, '\n');
  const lines: string[] = [];
  for (const raw of noBlocks.split('\n')) {
    const line = raw.trim();
    if (line === '') { lines.push(''); continue; }
    if (/^#{1,6}\s/.test(line)) { lines.push(''); continue; } // a heading is a label, not a sentence
    if (/^\|/.test(line) || /^([-*_]\s*){3,}$/.test(line) || /^>\s*$/.test(line)) { lines.push(''); continue; }
    const item = /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    const body = (item ? item[1]! : line).replace(/^>\s?/, '');
    if (item) lines.push('', endSentence(body), ''); // a list item is a sentence of its own
    else lines.push(body);
  }
  const text = lines.join('\n')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/https?:\/\/[^\s)]+/g, 'a link')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,;:!?]|$)/g, '$1$2')
    .replace(/~~(.+?)~~/g, '$1');
  // Paragraph and list breaks end a sentence; single line breaks inside a paragraph are spaces.
  return text.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean).map(endSentence).join(' ');
}

/** A sentence-like piece always ends with punctuation (a list item or paragraph without it gets a full stop; a trailing colon becomes one). */
function endSentence(s: string): string {
  const t = s.trim().replace(/:$/, '.');
  return t === '' || /[.!?…]["')\]]*$/.test(t) ? t : `${t}.`;
}

/** Sentences of plain text: a ., ! or ? followed by a space (or the end), not after a known abbreviation or a single initial. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  const re = /[.!?…]+["')\]]*(?=\s|$)/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const end = m.index + m[0].length;
    if (m[0].startsWith('.')) {
      const word = /([\p{L}.]+)$/u.exec(text.slice(start, m.index))?.[1]?.toLowerCase() ?? '';
      if (ABBREV.has(word) || /^\p{L}$/u.test(word)) continue;
    }
    const piece = text.slice(start, end).trim();
    if (piece) out.push(piece);
    start = end;
  }
  const rest = text.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}

/**
 * IDX-674 P0: a spoken-length summary of a finished answer: its first sentence (and the second when the first is short), from the
 * reply's own words by rules only (no model). Code, tables, links and headings never appear. null = nothing to say.
 */
export function spokenSummary(reply: string | null | undefined): string | null {
  if (!reply) return null;
  const all = sentences(plainText(reply));
  if (all.length === 0) return null;
  let out = all[0]!;
  for (let i = 1; i < Math.min(all.length, S.maxSentences) && out.length < S.shortChars; i += 1) out = `${out} ${all[i]!}`;
  if (out.length <= S.maxChars) return out;
  const cut = out.slice(0, S.maxChars - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > S.maxChars / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, '')}…`;
}

const D = PHONE_REMOTE.results.detail;
const NOT_DONE = new RegExp(`^(?:${D.notDoneLead.join('|')})\\b`, 'i');
const WHY = new RegExp(`\\b(?:${D.whyMarkers.join('|')})\\b`, 'i');
const CHECKS = D.checks.map((c) => ({ id: c.id, label: c.label, re: new RegExp(c.pattern, 'i') }));

/** Their words about what is left, as a label on its own ("Not done:", "**Still open**", "## Not checked"): the text after it, else the list or paragraph under it. */
const LEFT_LABEL = new RegExp(`^(?:#{1,6}\\s+|[-*+]\\s+)?(?:\\*\\*|__)?(?:${D.notDoneLabels.join('|')})(?:\\s+(?:and|or)\\s+[^.:*]{1,40})?\\s*(?:\\([^)]{1,40}\\))?\\s*(?:[:.]?(?:\\*\\*|__)|(?:\\*\\*|__)?[:.]|$)\\s*(.*)$`, 'i');

/** ticket 1903: what a reply lists as not done. The label itself is never an item, and a list under it ends at the next heading or paragraph. Pure. */
export function leftUndone(reply: string): string[] {
  const out: string[] = [];
  const add = (t: string): void => { const x = plainText(t).trim(); if (x.length > 2 && !NOTHING_LEFT.test(x)) out.push(clip(x)); };
  let under = false;
  let listed = false;
  for (const raw of reply.replace(/```[\s\S]*?(```|$)/g, '').split('\n')) {
    const line = raw.trim();
    const label = LEFT_LABEL.exec(line);
    if (label) { under = true; listed = false; if (label[1]) { add(label[1]); under = false; } continue; }
    if (!under || line === '') continue;
    const item = /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    // A sub-item belongs to the item above it.
    if (item && /^\s{2,}/.test(raw) && listed) continue;
    if (item) { add(item[1]!); listed = true; continue; }
    if (!listed && !/^(#|\||\*\*)/.test(line)) add(line);
    under = false;
  }
  return out;
}
/** A label that became a sentence of its own ("Not done."). */
const BARE_LABEL = new RegExp(`^(?:${D.notDoneLabels.join('|')})(?:\\s+(?:and|or)\\s+[^.:]{1,40})?[.:]?$`, 'i');
const NOTHING_LEFT = /^(?:nothing|none|n\/a|no\b.{0,20}\bleft)\b/i;

export interface ResultDetailShape {
  happened: string[];
  why: string[];
  notDone: string[];
  question: string | null;
  /** Checks whose last run proves something: passed or failed, with nothing changed after it. */
  checks: Array<{ id: string; label: string; ok: boolean }>;
  /** Checks that ran and prove nothing now (ticket 1918). `ok`: how a run that is now out of date ended. */
  unproven: Array<{ id: string; label: string; state: Exclude<CheckState, 'passed' | 'failed'>; ok: boolean }>;
}

function clip(s: string): string {
  if (s.length <= D.itemChars) return s;
  const cut = s.slice(0, D.itemChars - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > D.itemChars / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, '')}…`;
}

/**
 * The turn's checks from its shell calls, in order: the last run of each kind wins, so a failure that was fixed and run again reads as passed. A
 * failed chain of two checks says "Types or Tests failed" (the exit code does not say which).
 */
export function turnChecks(runs: readonly ShellRun[]): Pick<ResultDetailShape, 'checks' | 'unproven'> {
  const kinds = new Map<string, { state: CheckState; ok: boolean; group: number | null }>();
  runs.forEach((run, n) => {
    for (const hit of judgeRun(run, (step) => CHECKS.some((c) => c.re.test(step)))) {
      for (const c of CHECKS) if (c.re.test(hit.step)) kinds.set(c.id, { state: hit.state, ok: hit.ok, group: hit.together && hit.state === 'failed' ? n : null });
    }
  });
  const out: Pick<ResultDetailShape, 'checks' | 'unproven'> = { checks: [], unproven: [] };
  const done = new Set<number>();
  for (const c of CHECKS) {
    const k = kinds.get(c.id);
    if (!k) continue;
    let { id, label } = c;
    let state = k.state;
    if (k.group !== null) {
      if (done.has(k.group)) continue;
      const with_ = CHECKS.filter((x) => kinds.get(x.id)?.group === k.group);
      // One of the pair ran again since: whether this one ever ran is not known.
      const whole = runs[k.group] && judgeRun(runs[k.group]!, (step) => CHECKS.some((x) => x.re.test(step))).filter((h) => h.together).length === with_.length;
      if (whole) { done.add(k.group); id = with_.map((x) => x.id).join('+'); label = with_.map((x) => x.label).join(' or '); }
      else state = 'unknown';
    }
    if (state === 'passed' || state === 'failed') out.checks.push({ id, label, ok: state === 'passed' });
    else out.unproven.push({ id, label, state, ok: state === 'stale' && k.ok });
  }
  return out;
}

/**
 * IDX-746 P7: the detailed summary of a finished answer, by rules only. Every item is a sentence of the reply itself (a list item is one
 * sentence), sorted into: not done (starts with a "not done" phrase), why (carries a reason word), else what happened. `question` is the
 * last sentence ending in a question mark when the reply ends on it. `runs` are the turn's shell calls (`turnChecks`).
 */
export function resultDetail(reply: string | null | undefined, runs: readonly ShellRun[] = []): ResultDetailShape {
  const all = reply ? sentences(plainText(reply)).map((x) => x.trim()).filter(Boolean) : [];
  const happened: string[] = [];
  const why: string[] = [];
  // ticket 1903: the reply's own "Not done" list first; then single sentences that say it.
  const notDone: string[] = reply ? leftUndone(reply) : [];
  const known = new Set(notDone.map((x) => x.toLowerCase()));
  for (const s of all) {
    if (known.has(clip(s).toLowerCase()) || BARE_LABEL.test(s)) continue;
    if (notDone.some((x) => s.toLowerCase().endsWith(x.toLowerCase()))) continue;
    if (NOT_DONE.test(s.replace(/^[\p{P}\s]+/u, ''))) notDone.push(clip(s));
    else if (WHY.test(s)) why.push(clip(s));
    else happened.push(clip(s));
  }
  const last = all[all.length - 1];
  const question = last && /\?["')\]]*$/.test(last) ? clip(last) : null;
  const cap = (a: string[]) => a.slice(0, D.maxItems);
  // The closing question stays out of the lists: it is the next action, shown on its own.
  return { happened: cap(question ? happened.filter((x) => x !== question) : happened), why: cap(why), notDone: cap(notDone), question, ...turnChecks(runs) };
}
