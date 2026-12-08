import { GLOSSARY } from './config.js';

const R = GLOSSARY.roles;
const MIN = 60_000;
const HOUR = 60 * MIN;

/**
 * IDX-1608 / IDX-1591: what a coordinator chat (the CEO or a Team Lead) remembers, and how it starts fresh. Rules only: the app makes NO model call
 * of its own; everything here is built from rows the app already stores. Its own file so parallel work on config-master.ts does not collide;
 * `MASTER_CHAT.fresh`, `.asks` and `.decisions` are these three tables. Browser-safe: no node built-ins.
 */

export const ASK_STATES = ['open', 'handed', 'answered', 'dropped'] as const;
export type AskState = (typeof ASK_STATES)[number];
/** Who wrote a decision line: the person said it (a rule) or the coordinator inferred it (listed, never treated as a rule). */
export const DECISION_WHO = ['person_said', 'inferred'] as const;
export type DecisionWho = (typeof DECISION_WHO)[number];
/** Why a coordinator chat started a new provider conversation. */
export const FRESH_REASONS = ['share', 'idle', 'manual'] as const;
export type FreshReason = (typeof FRESH_REASONS)[number];
/** Why a fresh start did not happen (`off` = the Labs switch is Off). */
export const FRESH_BLOCKS = ['off', 'agent', 'turn', 'question', 'below'] as const;
export type FreshBlock = (typeof FRESH_BLOCKS)[number];

export const MASTER_FRESH = {
  labId: 'master.fresh',
  /** At the END of a turn, a coordinator chat whose context share is at or over this starts fresh (0.4 = 40 percent of its window). */
  contextShare: 0.4,
  /** The person was away longer than this AND the context share is over `idleShare`: the next message starts fresh. */
  idleMs: 6 * HOUR,
  idleShare: 0.15,
  /** The context figure arrives a moment after a turn ends; the end-of-turn check waits this long before it reads it. */
  settleMs: 2000,
  /** Agents that can take a fresh provider conversation for the same chat (Claude: `claude` starts a new session id). Others stay as they are. */
  kinds: ['claude'] as readonly string[],
  /** The brief: the last exchanges word for word (the person's message whole, the coordinator's answer cut from the end) and the caps of every list. */
  brief: {
    exchanges: 6,
    /** All the exchange text together; older exchanges go first. The person's newest message is never cut by this. */
    exchangeChars: 12_000,
    answerChars: 1_200,
    /** A person's message longer than this is cut (marked) so one huge paste cannot fill the new session. */
    userMessageMaxChars: 20_000,
    workRows: 20,
    needsRows: 10,
    asksRows: 20,
    decisionRows: 20,
    lineChars: 200,
    /** How many stored messages of the chat are read to find the last exchanges. */
    readMessages: 200,
  },
  copy: {
    dividerTitle: 'Fresh start · the earlier conversation stays here',
    dividerReason: { share: 'The conversation was getting long.', idle: 'You were away for a while.', manual: 'You asked for a fresh start.' } as Readonly<Record<FreshReason, string>>,
    show: 'Show what was handed over',
    hide: 'Hide',
    menu: 'Start fresh now',
    menuHint: `The ${R.teamLead} or ${R.ceo} starts a new conversation with a short brief built from the work list, your asks and your last messages. This chat, its name and its history stay.`,
    done: 'Started fresh. The next message carries the brief.',
    blocked: {
      off: 'Fresh starts are switched off in Settings > Data and about > Labs.',
      agent: 'This agent cannot start a new conversation inside the same chat.',
      turn: 'Wait until the reply is finished.',
      question: 'Answer the waiting question first.',
      below: 'Nothing to refresh yet.',
    } as Readonly<Record<FreshBlock, string>>,
    failed: 'Could not start fresh. Try again.',
    /** The brief itself (read by the agent). */
    brief: {
      intro: `Fresh start. Your earlier conversation with the ${R.owner} is still in this chat's history. This note gives you what you need to carry on. Read it first, then answer the ${R.owner}'s message below it.`,
      today: (day: string): string => `Today: ${day}.`,
      instructions: 'Standing instructions:',
      work: (shown: number, total: number): string => (shown < total ? `Work now (${shown} of ${total} shown):` : 'Work now:'),
      workNone: 'Work now: nothing on the list.',
      needs: `Waiting on the ${R.owner}:`,
      asks: `The ${R.owner}'s asks that are open or handed to a Worker:`,
      asksNone: `The ${R.owner}'s asks: none open.`,
      decisions: `Rules the ${R.owner} gave:`,
      inferred: 'Noted by you, not confirmed (not rules):',
      exchanges: (n: number): string => `The last ${n === 1 ? 'exchange' : `${n} exchanges`}, word for word:`,
      exchangesNone: 'No earlier messages.',
      owner: R.owner,
      you: 'You',
      cut: '[cut]',
      owner2: (owner: string | null): string => (owner ? ` · ${owner}` : ''),
      askLine: (text: string, age: string, repeat: number, to: string | null): string => `- "${text}" (asked ${age}${repeat > 1 ? `, ${repeat} times` : ''}${to ? `, handed to ${to}` : ''})`,
      closing: 'This is everything the app carries over. Check the tools for anything newer than this note.',
    },
  },
} as const;

export const MASTER_ASKS = {
  /** The person's own words are the one text kept: clipped to this. */
  textChars: 400,
  /** Per coordinator chat. A new row past the cap is refused (close or drop one first). */
  perChatMax: 500,
  listDefault: 50,
  listMax: 200,
  /** How many answered asks the Work column holds behind its "Show answered" fold. */
  answeredShown: 30,
  /** A word in a tool answer for the state of the linked work item. */
  linked: { review: 'Ready for review', done: 'Done' },
  copy: {
    groupTitle: 'Your asks',
    showAnswered: (n: number): string => `Show answered (${n})`,
    hideAnswered: 'Hide answered',
    repeat: (n: number): string => `asked ${n} times`,
    state: { open: 'Open', handed: 'Handed over', answered: 'Answered', dropped: 'Dropped' } as Readonly<Record<AskState, string>>,
    jumpHanded: 'Go to where it was handed over',
    jumpAnswered: 'Go to the answer',
    jumpAsked: 'Go to where you asked',
    empty: 'Nothing open.',
    notCoordinator: `Only the ${R.teamLead} or the ${R.ceo} keeps a list of asks.`,
    notFound: 'That ask is not on the list.',
    sameAsMissing: 'That earlier ask is not on the list. Note it as a new ask.',
    tooMany: 'Too many asks on this list. Drop or answer some first.',
    textBlank: 'Say what was asked.',
    itemMissing: 'That work item is not in the list.',
    handedNeeds: 'Say which work item or chat it was handed to.',
    changeNote: 'Noted an ask',
    changeRepeat: 'Noted that an ask was asked again',
    changeUpdate: 'Changed an ask',
    failed: 'Could not read the asks. Try again.',
  },
} as const;

export const MASTER_DECISIONS = {
  textChars: 300,
  /** Per scope (one project, or the all-projects list). */
  perScopeMax: 100,
  /** The one scope key of the all-projects list. */
  allKey: '*',
  copy: {
    menu: 'Decisions the coordinator noted',
    menuNone: 'No decisions noted yet.',
    scopeProject: 'This project',
    scopeAll: 'Every project',
    personSaid: 'You said',
    inferred: 'Inferred, not a rule',
    remove: 'Remove',
    removed: 'Removed',
    removeHint: 'Select to remove',
    textBlank: 'Say what was decided.',
    tooMany: 'Too many decisions on this list. Remove some first.',
    changeNote: 'Noted a decision',
    failed: 'Could not read the decisions. Try again.',
  },
} as const;
