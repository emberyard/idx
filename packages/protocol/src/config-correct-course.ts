/**
 * IDX-507: "Correct course". One action for every chat CLI that turns what the person typed into a short brief (what to stop,
 * what to do instead) and delivers it with the strongest method that CLI supports TODAY, without ever stopping a running tool
 * (Redirect stays a separate choice the person makes). Rules only, never a model. Its own file so other work on config does not collide.
 * Browser-safe: no node built-ins.
 *
 * What each CLI supports (docs/adapters/*.md, `SEND_MODE`):
 *  - Claude: reads a message in the same turn (Send now: a reply being written is cut, a running shell command or sub-agent moves to the
 *    background and keeps running). Method `now`.
 *  - Grok: queues a second prompt itself; ACP steer / interject is documented for the TUI only and NOT verified over ACP. Method `queue`
 *    (it runs when the current turn ends); the card says so.
 *  - Gemini, Cursor: a second prompt aborts the running one, so IDX holds the message and sends it when the turn ends. Method `queue`.
 *  - Antigravity (agy): terminal only, IDX never types into it. Not offered, with the reason.
 */
import { MODELS, PRODUCT_NAME, SEND_MODE, isSendingKind, sendingCopy, type SendingKind } from './config.js';

export const CORRECT_COURSE = {
  /** Labs switch id (`LABS.features`). Off = the action is not shown. */
  labId: 'chats.correct-course',
  copy: {
    label: 'Correct course',
    /** ticket 2003: the Send menu's line under the name: what differs from Send now, nothing else. */
    menuNow: 'Reworded as a change of direction, then sent now.',
    menuStep: 'Reworded as a change of direction. Read at the next step.',
    menuLater: 'Reworded as a change of direction. Read after this reply.',
    /** The composer button's hover text starts with this; the per-CLI sentence follows. */
    tooltip: 'Turn what you typed into a short correction and send it the strongest safe way for this agent. Nothing is stopped.',
    redirectNote: 'To stop the reply and send, use Redirect (⌘↵).',
    /** Why the action is dimmed or absent. */
    noChat: 'Correct course needs a chat that is working.',
    terminalOnly: `Antigravity runs in a terminal only: ${PRODUCT_NAME} never types into it. Correct it in its terminal.`,
  },
  /** Every brief begins with this line, so the chat row can recognise a correction (display only). */
  briefHead: 'Correction from the user, please apply it now:',
  /** The two optional labels a person may type; anything else is the "instead" part. */
  stopLabel: 'Stop',
  insteadLabel: 'Instead',
  /** A brief longer than this is cut (a correction is short; the rest stays in the person's message box). */
  maxBriefChars: 1_200,
  /** Delivery states shown on the sent correction, in order. */
  state: {
    queued: { id: 'queued', label: 'Correction queued' },
    seen: { id: 'seen', label: 'Correction seen' },
    applied: { id: 'applied', label: 'Correction applied' },
  },
  /** Hover text of the state chip (the CLI's name comes from `MODELS.providerLabel`). */
  stateTitle: {
    queued: (name: string, when: string) => `Waiting for ${name}. ${when}`,
    seen: (name: string) => `${name} has read it.`,
    applied: (name: string) => `${name} has read it and worked after it. IDX cannot see whether it did what you asked, only that it carried on.`,
  },
} as const;

export type CorrectionState = keyof typeof CORRECT_COURSE.state;

export interface CorrectionPlan {
  /** `now` = Send now (read in the same turn), `queue` = the normal mid-turn send (CLI queue, or held by IDX). Never `redirect`. */
  method: 'now' | 'queue';
  /** A queued message is read at the agent's next step; otherwise only when the reply ends. */
  nextStep?: boolean;
  /** One sentence for the hover text: when the agent gets it. */
  when: string;
}

/** The strongest safe method for a chat's CLI, or the reason there is none. Kinds that have no chat sending (terminal, agy) return a reason. */
export function correctionPlan(kind: string | undefined): { ok: true; plan: CorrectionPlan } | { ok: false; reason: string } {
  if (kind === undefined || !isSendingKind(kind)) {
    return { ok: false, reason: kind === 'agy' ? CORRECT_COURSE.copy.terminalOnly : CORRECT_COURSE.copy.noChat };
  }
  const name = MODELS.providerLabel[kind];
  const mode = SEND_MODE[kind as SendingKind];
  if (mode === 'steer' && sendingCopy(kind as SendingKind).noNow !== undefined) return { ok: true, plan: { method: 'queue', nextStep: true, when: `${name} reads it at its next step. ${CORRECT_COURSE.copy.redirectNote}` } };
  if (mode === 'steer') return { ok: true, plan: { method: 'now', when: `${name} reads it in this reply; a running command or agent moves to the background and keeps running.` } };
  if (mode === 'native-queue') return { ok: true, plan: { method: 'queue', when: `${name} queues it and runs it when this reply ends (it cannot take one mid-step yet). ${CORRECT_COURSE.copy.redirectNote}` } };
  return { ok: true, plan: { method: 'queue', when: `${name} cannot take a message midway, so IDX holds it and sends it when the reply ends. ${CORRECT_COURSE.copy.redirectNote}` } };
}

/**
 * The brief for a typed correction. "Stop: x" and "Instead: y" lines (any case) are used as written; anything else is the
 * "Instead" part. Pure and deterministic; never adds facts the person did not write.
 */
export function composeBrief(raw: string): string {
  const text = raw.trim();
  let stop = '';
  const rest: string[] = [];
  let instead = '';
  const label = (l: string): RegExp => new RegExp(`^\\s*${l}\\s*[:\\-]\\s*(.*)$`, 'i');
  for (const line of text.split('\n')) {
    const s = label(CORRECT_COURSE.stopLabel).exec(line);
    const i = label(CORRECT_COURSE.insteadLabel).exec(line);
    if (s) stop = s[1]!.trim();
    else if (i) instead = i[1]!.trim();
    else rest.push(line);
  }
  const free = rest.join('\n').trim();
  const todo = [instead, free].filter((p) => p !== '').join('\n');
  const lines: string[] = [CORRECT_COURSE.briefHead];
  if (stop !== '') lines.push(`${CORRECT_COURSE.stopLabel}: ${stop}`);
  lines.push(`${CORRECT_COURSE.insteadLabel}: ${todo === '' ? text : todo}`);
  const out = lines.join('\n');
  return out.length > CORRECT_COURSE.maxBriefChars ? out.slice(0, CORRECT_COURSE.maxBriefChars) : out;
}

/** Is this stored message text a correction brief? (Display only: chooses the state chip.) */
export const isCorrection = (text: string): boolean => text.startsWith(CORRECT_COURSE.briefHead);

/**
 * Where a sent correction stands. `queued`: not delivered yet (held by IDX or the CLI). `seen`: the agent has it. `applied`: the agent
 * has also produced output after it. Pure over what the window already holds.
 */
export function correctionState(input: { queued: boolean; seen: boolean; agentWorkedAfter: boolean }): CorrectionState {
  if (input.queued && !input.seen) return 'queued';
  return input.agentWorkedAfter ? 'applied' : 'seen';
}
