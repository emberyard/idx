/**
 * ticket 1918: what counts as a passed check. A command's exit code says how its LAST step ended, so a check that is piped (`test | tail`), followed
 * by `;`, `||` or `&`, never proves anything; a call with no result, one cut off and one sent to the background are not finished. Rules only. Pure.
 */
export type CheckState = 'passed' | 'failed' | 'unfinished' | 'unknown' | 'stale';

export interface ShellRun {
  command: string;
  /** null = no result: still running, or cut off. */
  result: { failed: boolean; output?: string | undefined } | null;
  /** Sent to run behind the turn: its result only says that it started. */
  background?: boolean | undefined;
  /** A file changed after it. */
  stale?: boolean | undefined;
}

/** Words the CLIs write on a call that did not get to its end. */
const CUT_OFF = /\b(?:interrupted by|request interrupted|was aborted|command aborted|timed out after|doesn't want to proceed|tool use was rejected|permission denied by|declined)\b/i;
/** A step that only reads or names things is not a run of what it names (`grep vitest`, `pnpm add -D jest`). */
const NOT_A_RUN = /^(?:\w+=\S*\s+)*(?:grep|rg|cat|ls|find|echo|printf|sed|awk|head|tail|git|which|rm|cp|mv|pkill|ps|kill|man|wc|code|open)\b|^(?:pnpm|npm|yarn|bun)\s+(?:add|remove|install|uninstall|i)\b/;
const SPLIT = /(\|\||&&|\|&|\||;|\n|(?<![<>&])&(?![>&]))/;

interface Step { text: string; after: string }

function steps(command: string): Step[] {
  let c = command.trim();
  const wrapped = /^(?:\S*\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(c);
  if (wrapped) c = wrapped[2]!;
  c = c.replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?(?:\n\s*\2(?=\n|$)|$)/g, '')
    .replace(/\\\n/g, ' ')
    .replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, '""');
  const parts = c.split(SPLIT);
  const out: Step[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const text = parts[i]!.trim().replace(/^[({]\s*/, '');
    const after = parts[i + 1] ?? '';
    if (text !== '') out.push({ text, after });
    // A blank piece (a trailing newline, `&&` at a line end) keeps the stronger join of the step before it.
    else if (out.length > 0 && after !== '' && after !== '\n') out[out.length - 1]!.after = after;
  }
  if (out.length > 0 && out[out.length - 1]!.after !== '&') out[out.length - 1]!.after = '';
  return out;
}

export interface Judged {
  /** How the check steps of this command ended. */
  state: CheckState;
  /** Before staleness: what the run itself showed. */
  ok: boolean;
  /** The check steps that share that ending, as written (quotes emptied). */
  step: string;
}

/**
 * Every step of the command that `isCheck` calls a check, with how it ended. A failed `a && b` chain of checks cannot say which one failed: both come
 * back failed with `together` set.
 */
export function judgeRun(run: ShellRun, isCheck: (step: string) => boolean): Array<Judged & { together: boolean }> {
  const all = steps(run.command);
  const pipefail = /\bset\s+-[a-z]*o\s+pipefail\b/.test(run.command);
  const hits = all.flatMap((s, i) => (!NOT_A_RUN.test(s.text) && isCheck(s.text) ? [i] : []));
  const cut = run.result === null || run.background === true || (run.result.failed && CUT_OFF.test(run.result.output ?? ''));
  const carries = (join: string): boolean => join === '&&' || (pipefail && (join === '|' || join === '|&'));
  // The command's exit code is this step's only when every step after it needed it to succeed.
  const trusted = (i: number): boolean => all[i - 1]?.after !== '||' && all.slice(i, -1).every((s) => carries(s.after)) && all[all.length - 1]!.after !== '&';
  const known = hits.filter(trusted);
  const failed = run.result?.failed === true;
  // Something that is not a check ran after it and the command failed: that may be what failed.
  const elsewhere = (i: number): boolean => failed && all.slice(i + 1).some((_, k) => !hits.includes(i + 1 + k));
  return hits.map((i) => {
    const ok = !failed;
    const state: CheckState = cut || all[all.length - 1]!.after === '&' ? 'unfinished'
      : !trusted(i) || elsewhere(i) ? 'unknown'
        : run.stale === true ? 'stale' : failed ? 'failed' : 'passed';
    return { state, ok, step: all[i]!.text, together: failed && known.length > 1 && known.includes(i) };
  });
}
