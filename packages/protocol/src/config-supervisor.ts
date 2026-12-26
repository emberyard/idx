/**
 * ticket 506: the supervisor, first slice (Observe + Alert). Rules only: no model, no network, no spend. It reads what the host already
 * stores for a working chat (its newest rows, the CLI's own cost reports, the time ledger) and raises a flag when one of four things
 * holds: no progress for a while (Stuck), the last tool steps all failed (Failing), the same tool called with the same input again and
 * again (Loop), the chat's spend crossed the chat budget (Budget). A flag is a plain reason plus the numbers behind it. Nothing is
 * stopped or changed for the person: a flag shows in Diagnostics ▸ Supervisor, in the app as an attention note and, when the phone
 * wants it, as one phone alert. Pure logic: `supervisor.ts`. Its own file, not config.ts, so other work on config does not collide.
 * Browser-safe: no node built-ins. A later slice puts rules at the tool boundary (the supervisor answering before a call runs); not here.
 */

export type SupervisorRuleId = 'stuck' | 'failing' | 'loop' | 'budget';

interface RuleRow {
  readonly word: string;
  readonly label: string;
  readonly help: string;
  /** '' = no number to set. */
  readonly unit: string;
  readonly defaultValue: number;
  readonly limits: { readonly min: number; readonly max: number };
}

const limits = (min: number, max: number) => ({ min, max }) as const;

export const SUPERVISOR = {
  labId: 'supervisor',
  /** Order in Settings, Diagnostics and the tie-break when a chat has several flags. */
  ids: ['loop', 'failing', 'stuck', 'budget'] as readonly SupervisorRuleId[],
  rules: {
    stuck: {
      word: 'Stuck', label: 'No progress for a while',
      help: 'A working chat that has reported nothing for this long and has no tool step still running. It is listed under Needs you.',
      unit: 'minutes', defaultValue: 10, limits: limits(1, 240),
    },
    failing: {
      word: 'Failing', label: 'Tool steps keep failing',
      help: 'This many tool steps in a row failed in the current reply, with no success in between.',
      unit: 'failed steps in a row', defaultValue: 3, limits: limits(2, 20),
    },
    loop: {
      word: 'Loop', label: 'Same call again and again',
      help: 'The same tool with the same input was called this many times in the newest tool calls of the current reply, a sign the agent is going round in circles.',
      unit: 'identical calls', defaultValue: 4, limits: limits(3, 30),
    },
    budget: {
      word: 'Budget', label: 'Chat spend crossed its budget',
      help: 'The chat\'s cost, as its agent reports it, reached the chat budget in Settings ▸ Notifications ▸ Spend alerts. Without a budget there is nothing to cross; an agent that reports no cost is "not measured", never zero.',
      unit: '', defaultValue: 0, limits: limits(0, 0),
    },
  } as Readonly<Record<SupervisorRuleId, RuleRow>>,
  /** The host looks at working chats this often (ms), and never at a chat that is not working. */
  tickMs: 20_000,
  /** A gap between two checks longer than this = the Mac slept (or the host was frozen): silence before it does not count. */
  wakeGapMs: 120_000,
  /** "Wait" on a silent chat: not said again for this long. */
  waitMs: 30 * 60_000,
  /** Newest rows read per chat (the loop and failure rules scan back to the person's last message inside them). */
  scanMessages: 200,
  /** How many of the newest tool calls the loop rule compares. */
  loopWindow: 12,
  /** Cost burn rate: the span (ms) the rate is taken over, and the least span that gives a rate at all. */
  burnWindowMs: 15 * 60_000,
  burnMinSpanMs: 60_000,
  /** One in-app note per chat and rule at most this often (ms); the phone adds its own cooldown. */
  alertCooldownMs: 10 * 60_000,
  /** The in-app note is set this far ahead (the local notification path takes a future time). */
  alertDelayMs: 1_000,
  /** Diagnostics reads the list again this often while it is open (ms). */
  uiRefreshMs: 5_000,
  /** Flags kept for Diagnostics at most. */
  listMax: 50,
  /** Characters of a tool name and its input kept in a reason. */
  maxCallChars: 80,
  copy: {
    section: 'Chat flags',
    hint: 'Watches every working chat by rules, with no model and no cost. A flag says what it saw and the numbers behind it; it never stops or changes a chat.',
    empty: 'No flags. Every working chat looks fine.',
    off: 'The Supervisor is off.',
    watching: (n: number): string => (n === 1 ? 'Watching 1 working chat.' : `Watching ${n} working chats.`),
    flagsAria: 'Chats the Supervisor flagged',
    open: 'Open this chat',
    waitingOnYou: 'Waiting on you',
    waitingOnAgent: 'Agent working',
    burn: 'Spend rate',
    burnPerHour: (usd: string): string => `${usd} per hour`,
    notMeasured: 'not measured',
    budgetLeft: (usd: string, minutes: number): string => `${usd} left; at this rate about ${minutes} min`,
    // One sentence per rule. `who` = the CLI's name.
    stuck: (who: string, age: string): string => `${who} is working but nothing new was stored for ${age}. A long silent step looks the same as a hang, so this says "no progress", not why.`,
    failing: (who: string, n: number): string => `The last ${n} tool steps ${who} ran all failed, one after another.`,
    loop: (who: string, n: number, call: string): string => `${who} called ${call} ${n} times with the same input in its newest tool calls.`,
    budget: (spent: string, budget: string): string => `This chat has cost about ${spent} (the agent’s estimate, not a bill); the chat budget is ${budget}.`,
    alertTitle: { stuck: 'No progress for a while', failing: 'Failing repeatedly', loop: 'Repeating the same call', budget: 'Over its budget' } as Readonly<Record<SupervisorRuleId, string>>,
    settingsTitle: 'Supervisor thresholds',
    on: 'On', off2: 'Off',
    reset: 'Reset to default',
    invalid: (min: number, max: number): string => `Enter a whole number from ${min} to ${max}.`,
    settingsNote: 'Rules only: nothing here calls a model or the network. Changes apply on the next check. The chat budget is Settings ▸ Notifications ▸ Spend alerts.',
  },
} as const;

/** A rule is on unless the person turned it off. */
export const supervisorRuleOn = (id: SupervisorRuleId, off: readonly unknown[]): boolean => !off.includes(id);

/** The threshold a rule runs with: the person's whole number inside the rule's range, else the default. */
export function resolveSupervisorLimit(id: SupervisorRuleId, raw: number | null | undefined): number {
  const r = SUPERVISOR.rules[id];
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= r.limits.min && raw <= r.limits.max ? raw : r.defaultValue;
}
