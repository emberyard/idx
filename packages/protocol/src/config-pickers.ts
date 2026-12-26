/**
 * IDX-1707, 1953: the message box names its model in one word (agent mark, model, account and effort when not usual); one press opens the one
 * model list, which holds agents, accounts and effort. Words for all of it live here.
 * Its own file so parallel work on config.ts does not collide. Browser-safe: no node built-ins.
 */

/** USD for a per-million price: two decimals, three below a cent-ish ($0.165 stays $0.165). */
const money = (n: number): string => (Math.round(n * 100) / 100 === n ? n.toFixed(2) : String(Math.round(n * 1000) / 1000));

export const COMPOSER_PICKERS = {
  copy: {
    group: 'Agent, account, model and effort',
    /** ticket 1953: a new chat that opens in a terminal: an agent that cannot. */
    chatOnly: 'Chat only',
    effort: 'Effort',
    /** The model word's accessible name. */
    merged: (summary: string): string => `Agent, account, model and effort: ${summary}`,
    opensAs: 'Opens as',
    noTerminal: (cli: string): string => `${cli} cannot start in a terminal from here yet.`,
    terminalNeedsProject: 'A terminal chat opens in a project. Pick a project first.',
    continueElsewhere: 'Continue with another agent…',
    continueNothing: 'Send a message first: there is nothing to hand off yet.',
    effortFor: (model: string): string => `Effort for ${model}`,
    effortDefault: 'Default',
    /** ticket 1804, 2048: a new chat's model chip while the agent's model list is not read yet: what a press does, true whatever the model is. A started chat shows its agent alone. */
    modelUnreadWord: 'Choose model',
    modelUnreadName: 'model list not read yet',
    noEffort: 'This model has no effort setting.',
    openInTerminal: 'Open in terminal',
  },
  /** IDX-2057: the left column of the model list (Favourites, then the agents). */
  rail: {
    label: 'Agents',
    favourites: 'Favourites',
    newChat: 'Continue in a new chat',
    newChatTag: 'New chat',
  },
  /** IDX-2057: the account control of the message box. Never a figure for something not reported. */
  account: {
    payPerUse: 'Pay per use',
    freeOnThisMac: 'Free, on this Mac',
    notReported: 'Limit not reported',
    forThisChat: (agent: string): string => `${agent} account for this chat`,
    plan: (agent: string): string => `${agent} plan`,
  },
  /** IDX-1700: what a Venice model row says (OpenCode's `venice/*` models), from Venice's own list. Never a made-up price or tier. */
  venice: {
    uncensoredTag: 'Uncensored',
    privacy: { private: 'Private', anonymized: 'Anonymized', e2ee: 'E2EE' },
    privacyHover: {
      private: 'Private: Venice keeps no copy of your prompts or replies.',
      anonymized: 'Anonymized: the model\'s maker may see the request, but not who sent it.',
      e2ee: 'End-to-end encrypted: only you and the model can read the request.',
    },
    /** The right-hand figure of a row: "$0.20 / $0.90". */
    price: (input: number, output: number): string => `$${money(input)} / $${money(output)}`,
    priceHover: (input: number | null, output: number | null): string => `Per million tokens: ${input === null ? 'input not reported' : `$${money(input)} in`}, ${output === null ? 'output not reported' : `$${money(output)} out`}.`,
    priceNotReported: 'Price not reported',
    /** A Venice row whose list could not be read (offline, switched off, or the model is not in it). */
    notReported: 'Venice price and privacy: not reported',
    /** Venice's note on the uncensored mark. */
    uncensoredHover: 'Uncensored: Venice applies minimal content filtering to this model. The model\'s maker may still filter.',
  },
} as const;
