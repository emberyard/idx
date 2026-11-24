import { splitCommand } from '@idx/protocol/approvals';
import { REVIEW } from '@idx/protocol/config-review';

/**
 * IDX-1166 lane C (spec 6.5 #2): the agent's own `git push` and `gh pr create|edit|merge|ready` while the chat's ship hold is on. Pure: it only
 * reads the command text. The approval service holds a request this finds as High risk (rule `ship.hold`, level `serious`) in every mode,
 * including Bypass. It errs toward holding: a `git push` inside a quoted string or a wrapper (`sudo`, `env`, `bash -c`) counts too.
 */

export const SHIP_HOLD_RULE = 'ship.hold';

const WORD_SPLIT = /[\s;&|()`<>]+/;
/** git and gh options that take a value in the next word (skipped when looking for the sub-command). */
const GIT_VALUE_OPTS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--super-prefix', '--config-env']);
const GH_VALUE_OPTS = new Set(['-R', '--repo', '--hostname']);

const base = (w: string): string => w.slice(w.lastIndexOf('/') + 1);

/** The first word after `at` that is not an option (and not an option's value). */
function nextCommand(words: readonly string[], at: number, valueOpts: ReadonlySet<string>): { word: string; index: number } | null {
  for (let i = at + 1; i < words.length; i += 1) {
    const w = words[i]!;
    if (w.startsWith('-')) { if (valueOpts.has(w)) i += 1; continue; }
    return { word: w, index: i };
  }
  return null;
}

/** The command text of a request, when it carries one (Bash, a CLI's shell tool). */
export function commandOf(input: unknown): string | null {
  if (typeof input !== 'object' || input === null) return null;
  const c = (input as { command?: unknown }).command;
  if (typeof c === 'string') return c;
  if (Array.isArray(c) && c.every((x) => typeof x === 'string')) return (c as string[]).join(' ');
  return null;
}

/** A held write inside one already-split word list, or null. */
function heldIn(words: readonly string[]): string | null {
  for (let i = 0; i < words.length; i += 1) {
    const name = base(words[i]!);
    if (name === 'git') {
      const sub = nextCommand(words, i, GIT_VALUE_OPTS);
      if (sub !== null && REVIEW.shipHold.git.includes(sub.word)) return `git ${sub.word}`;
    } else if (name === 'gh') {
      const group = nextCommand(words, i, GH_VALUE_OPTS);
      if (group !== null && group.word === 'pr') {
        const verb = nextCommand(words, group.index, GH_VALUE_OPTS);
        if (verb !== null && REVIEW.shipHold.gh.includes(`pr ${verb.word}`)) return `gh pr ${verb.word}`;
      }
    }
  }
  return null;
}

/**
 * Which held write the command contains (`git push`, `gh pr create`, ...), or null.
 * Quoted text is also split (`bash -c "git push"`), but a path that already arrived as one word
 * (`git -C '/tmp/my project' push`) is read whole first so the space cannot hide the sub-command.
 */
export function shipHeldWrite(command: string): string | null {
  const { segments } = splitCommand(command);
  for (const seg of segments) {
    const split = seg.words.flatMap((w) => w.split(WORD_SPLIT)).filter((w) => w !== '');
    const hit = heldIn(seg.words) ?? heldIn(split);
    if (hit !== null) return hit;
  }
  return null;
}

/** The reason to show on the held card, or null when this request is not held. `held` = the chat's ship hold flag. */
export function shipHoldReason(held: boolean, tool: string, input: unknown): string | null {
  if (!held) return null;
  void tool;
  const c = commandOf(input);
  if (c === null) return null;
  return shipHeldWrite(c) === null ? null : REVIEW.shipHoldReason;
}
