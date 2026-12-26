import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * UX writing lint (docs/UX-WRITING.md). The words a person reads must use the one glossary term for each idea. This scans the
 * string literals of the shared copy modules and the three apps; comments, identifiers, paths and `${...}` expressions are not copy.
 * A literal that must keep an old word (a vendor's own screen text, saved data, a note for the agent) is listed in `KEEP` with the reason.
 */
const ROOT = join(__dirname, '..', '..', '..');
const DIRS = ['packages/protocol/src', 'apps/renderer/src', 'apps/phone/src', 'apps/mobile/src'];
/** Files that are not user copy: test fixtures, the dev capture and kit sheets, agent-facing tool text, hidden search keywords, wire shapes. */
const SKIP_FILE = /(\.test\.tsx?|\.stories\.tsx?|changelog\.ts)$|\/test\/|\/capture\/|__kit__|control-tools\.ts|config-compat\.ts|settingsIndex\.ts|\/schemas\//;

const KEEP = new Map<string, string>([
  ['New session', 'saved data: the old default title of a chat, matched to clear it'],
  ['[Binary content omitted from previous turn to conserve memory]', "the Gemini CLI's own stand-in for an old picture, matched in its session file"],
  ['Allow for this session', "the Gemini screen's own words, matched in its output"],
  ['Allow sandbox bypass', "the agy screen's own words, matched in its output"],
  ['- Never wait idle: while something runs, start another thread.', 'a rule handed to the agent, not shown in the app'],
  ['hread of work', 'the work list\'s own name for a thread of work, as the owner approved it for Activity (2 Dec 2026)'],
  ['board home cockpit', 'hidden search keywords for the old names'],
  ["You've hit your session limit", "the Claude screen's own words, replayed by the limit simulator and matched in its output"],
]);

const BANNED: readonly { name: string; re: RegExp }[] = [
  { name: 'Bypass (say "Run without asking")', re: /\bbypass(?:ed|es|ing)?\b/i },
  { name: 'session (say "chat")', re: /\bsessions?\b/i },
  { name: 'thread (say "chat")', re: /\bthreads?\b/i },
  { name: 'Park (say "Archive")', re: /\bpark(?:s|ed|ing)?\b/i },
  { name: 'Put away (say "Archive")', re: /\bput away\b/i },
  { name: 'turn as a noun (say "reply")', re: /\b(?:this|that|the|a|each|every|last|latest|current|per|next|previous|running|fix|whole|its|first|any) turn\b|\bmid-turn\b|\bturns\b(?! (?:on|off))/i },
  { name: 'CLI (say "agent", or the product name: Claude, Gemini CLI)', re: /(?<!\b(?:Gemini|Cursor|Codex|Antigravity|Kimi|Grok|OpenCode|Qwen|Copilot|Amp|Droid|Goose|Crush|Auggie|Kiro|Qoder) )\bCLIs?\b/ },
  { name: 'Board / Cockpit (say "Inbox")', re: /\bBoard\b|\bcockpit\b/i },
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (n === 'node_modules' || n === 'dist') return [];
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) && !SKIP_FILE.test(p) ? [p] : [];
  });
}

/** Prose of every string literal on the line: `${...}` removed, single lowercase tokens (ids, import paths, class lists without spaces) ignored. */
function prose(line: string): string[] {
  if (/^\s*(\/\/|\*|\/\*)/.test(line) || /^\s*import\b|\bfrom '/.test(line)) return [];
  // docs/DESIGN.md (the standing design) names the button "Undo this turn"; only that exact name is let through.
  return [...line.replace(/\/\*.*?\*\//g, ' ').replaceAll('Undo this turn', 'Undo this reply').matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/g)]
    .map((m) => m[2]!.replace(/\$\{[^}]*\}/g, ' ').trim())
    .filter((s) => (/ /.test(s) || /^[A-Z]/.test(s)) && !(!/ /.test(s) && /^[a-z]|[:=\[]/.test(s)) && !/^[\w./@:-]+$/.test(s) && !/^\[data-/.test(s) && !/\b(?:flex|grid|absolute|relative|text-|bg-|px-|py-|gap-)/.test(s));
}

describe('UX writing: one word per idea (docs/UX-WRITING.md)', () => {
  it('no banned word appears in user-facing copy', () => {
    const hits: string[] = [];
    for (const d of DIRS) for (const f of files(join(ROOT, d))) {
      let agentFacing = false; // the working-rules pack is text handed to the agent, so it keeps its own words
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/^export const WORKING_RULES = \{/.test(line)) agentFacing = true;
        else if (agentFacing && /^\} as const;/.test(line)) { agentFacing = false; return; }
        if (agentFacing) return;
        // The glossary's own banned list is the one place the old words are written down.
        if (f.endsWith('protocol/src/config.ts') && /^\s*\/.*\/i?,/.test(line)) return;
        for (const s of prose(line)) {
          if (KEEP.has(s.trim()) || [...KEEP.keys()].some((k) => s.includes(k))) continue;
          for (const b of BANNED) if (b.re.test(s)) hits.push(`${relative(ROOT, f)}:${i + 1} [${b.name}] ${s.trim().slice(0, 90)}`);
        }
      });
    }
    expect(hits).toEqual([]);
  }, 30_000); // reads every source file of the four apps: slow on a busy machine
});
