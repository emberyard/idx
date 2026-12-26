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
    free: 'Free',
    notReported: 'Limit not reported',
    forThisChat: (agent: string): string => `${agent} account for this chat`,
    plan: (agent: string): string => `${agent} plan`,
  },
  /**
   * IDX-2057: OpenCode's models by where they run, from the providers it reports. `runsHere` are words in a provider's id or name that say it
   * runs on this Mac; `runsElsewhere` words overrule them (a tunnel to a rented server is not this Mac). A local address alone proves nothing.
   */
  places: {
    label: 'Where the model runs',
    runsHere: ['ollama', 'lm studio', 'lm-studio', 'lmstudio', 'llama.cpp', 'llama-cpp', 'llamacpp', 'llama-server', 'mlx', 'local', 'this mac'],
    runsElsewhere: ['cloud', 'remote', 'rented', 'aws', 'ec2', 'gcp', 'azure', 'gpu', 'tunnel', 'ssh', 'tailscale', 'runpod', 'modal', 'vast', 'lambda'],
    all: 'All',
    mac: 'On this Mac',
    macShort: 'This Mac',
    venice: 'Venice',
    free: 'Free',
    openCode: 'OpenCode',
    costFree: 'free',
    costPaid: 'pay per use',
    uncensored: 'Uncensored',
    showAll: (n: number): string => `Show all ${n}`,
    none: 'No model matches',
    /** A group shows this many in All before "Show all". */
    shortGroup: 5,
  },
  /**
   * IDX-2057: whether a model is uncensored, in this order: the person's own mark, the provider's own flag (Venice), then these word starts
   * in its id or name (any case). A flag of false or none never blocks a name match. Not "nsfw": that says what a model learned, not what it refuses.
   */
  uncensored: {
    words: ['uncensor', 'decensor', 'ablit', 'obliterat', 'unrestrict', 'derestrict', 'unfilter', 'heretic', 'jailbr', 'amoral', 'josiefied', 'dolphin'],
    hover: { you: 'Uncensored: marked by you.', provider: 'Uncensored: Venice says so.', name: 'Uncensored: from its name.' },
    menu: { label: (model: string): string => `Options for ${model}`, yes: 'Mark as uncensored', no: 'Not uncensored', auto: 'Back to automatic' },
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
