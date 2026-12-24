import type { HookCallback } from '@anthropic-ai/claude-agent-sdk';
import { WAIT_GUARD } from '@idx/protocol/config';
import { isObj } from './mapper.js';

/** One held-back wait: why, and a capped form to use instead. */
export interface WaitVerdict { reason: string; suggest: string }

const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };

/** Seconds one `sleep` argument asks for ("90", "1.5m", "2h"), or null when it is not a plain duration. */
function sleepArgSeconds(arg: string): number | null {
  const m = /^(\d+(?:\.\d+)?)([smhd]?)$/i.exec(arg);
  if (!m) return null;
  return Number(m[1]) * (UNIT_SECONDS[(m[2] ?? '').toLowerCase() || 's'] ?? 1);
}

/** The longest foreground `sleep` in a command, in seconds (0 when none). `sleep 30 60` sleeps their sum. */
function longestSleep(command: string): number {
  let longest = 0;
  for (const m of command.matchAll(/(?:^|[\s;&|(`])sleep((?:[^\S\n]+[^\s;&|)`]+)+)/g)) {
    const args = (m[1] ?? '').trim().split(/\s+/);
    let total = 0;
    for (const a of args) { const s = sleepArgSeconds(a); if (s === null) { total = 0; break; } total += s; }
    longest = Math.max(longest, total);
  }
  return longest;
}

interface Loop { cond: string; body: string }
/** `until|while <cond>; do <body>; done`, innermost-agnostic and good enough to judge a poll loop. */
function loopsIn(command: string): Loop[] {
  const out: Loop[] = [];
  for (const m of command.matchAll(/\b(?:until|while)\b([\s\S]*?);?\s*\bdo\b([\s\S]*?)\bdone\b/g)) out.push({ cond: m[1] ?? '', body: m[2] ?? '' });
  return out;
}

const WAITS_ON_PID = /\bkill\s+-0\b|\bwait\s+\$?[\w{}!]+|\bps\s+-p\b/;
const READS_INPUT = /\bread\b/;
const ALWAYS_TRUE = /^\s*(?:true|:|\[\s*1\s*\]|\[\[\s*1\s*\]\])\s*$/;

/** `pgrep -f <pattern>` calls: the pattern text with its quotes removed. */
function pgrepPatterns(command: string): { call: string; pattern: string }[] {
  const out: { call: string; pattern: string }[] = [];
  for (const m of command.matchAll(/\bpgrep\s+(?:-[a-zA-Z]*f[a-zA-Z]*)\s+(?:-[a-zA-Z]+\s+)*("[^"]*"|'[^']*'|[^\s;&|)]+)/g)) {
    const pattern = (m[1] ?? '').replace(/^["']|["']$/g, '');
    if (pattern.length >= 3) out.push({ call: m[0], pattern });
  }
  return out;
}

/**
 * What is wrong with how this shell command waits, or null. Three things, all of them the kind that hangs a turn for hours:
 * a long foreground sleep, a poll loop with no cap, and `pgrep -f` where the pattern also sits in the command's own text.
 * A command run in the background is never judged: it cannot hold the turn.
 */
export function judgeWait(command: string, background = false): WaitVerdict | null {
  if (background) return null;
  const cmd = command.replace(/#[^\n]*$/gm, '');
  const pgreps = pgrepPatterns(cmd);
  const loops = loopsIn(cmd);
  const inLoop = (call: string): boolean => loops.some((l) => l.cond.includes(call) || l.body.includes(call));
  for (const p of pgreps) {
    const rest = cmd.replace(p.call, '');
    if (inLoop(p.call) || rest.includes(p.pattern)) return { reason: WAIT_GUARD.reasons.pgrep, suggest: WAIT_GUARD.suggest.pgrep };
  }
  for (const l of loops) {
    if (WAITS_ON_PID.test(l.cond) || READS_INPUT.test(l.cond)) continue;
    const polls = /\bsleep\b/.test(l.body) || ALWAYS_TRUE.test(l.cond);
    if (polls && !WAIT_GUARD.capPattern.test(`${l.cond}\n${l.body}`)) return { reason: WAIT_GUARD.reasons.loop, suggest: WAIT_GUARD.suggest.loop };
  }
  const slept = longestSleep(cmd);
  if (slept > WAIT_GUARD.maxSleepSeconds) return { reason: WAIT_GUARD.reasons.sleep(Math.round(slept)), suggest: WAIT_GUARD.suggest.sleep };
  return null;
}

/** PreToolUse on Bash: hold back a command that waits without a cap, with the reason and the capped form. */
export function waitGuardHook(report?: (command: string, verdict: WaitVerdict) => void): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return { continue: true };
    const inp = isObj(input.tool_input) ? input.tool_input : {};
    const command = typeof inp.command === 'string' ? inp.command : '';
    const verdict = judgeWait(command, inp.run_in_background === true);
    if (verdict === null) return { continue: true };
    try { report?.(command, verdict); } catch { /* reporting is a convenience */ }
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `${verdict.reason} ${verdict.suggest}` } };
  };
}
