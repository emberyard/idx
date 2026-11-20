/**
 * IDX-726 + IDX-627: "Jira and PR beside the chat". Read-only. A ticket key typed in New chat loads its title and description from
 * Jira into the first message; the chat keeps the key as a chip in its header; the header also shows the open pull request of the
 * chat's branch and its checks, read through the person's own `gh`. IDX never writes to Jira or GitHub, never signs in for the person
 * and never asks for more than the Jira token they paste. One new file (not config.ts) so parallel work does not collide.
 * Browser-safe: no node built-ins.
 */
export const JIRA_LINKS = {
  /** The Labs row (`LABS.features`, config.ts). */
  labId: 'integrations.jira-pr',
  /** A whole ticket key: PROJECT-123 (project 2 to 10 letters, digits or _, starting with a letter). */
  keyPattern: /^[A-Z][A-Z0-9_]{1,9}-[1-9][0-9]{0,6}$/,
  /** A key inside typed text (no letter or digit on either side). */
  keyInText: /(?<![A-Za-z0-9_-])[A-Z][A-Z0-9_]{1,9}-[1-9][0-9]{0,6}(?![A-Za-z0-9_-])/,
  /** Host `settings` rows (no migration): the site, the email and the sealed-secret ref; and `<prefix><session id>` = the chat's key. */
  settingsKey: 'jira:config',
  chatKeyPrefix: 'jira:chat:',
  /** `/rest/api/3/issue/{key}` asks for these fields only (read-only GET). */
  fields: 'summary,description',
  /** IDX-520 (Sync check): the status only, and the status category that means finished (Jira's own, not a status name). */
  statusFields: 'status',
  doneCategory: 'done',
  fetchTimeoutMs: 10_000,
  /** HTTP statuses Jira's answer is sorted by, and how much of a mistyped key is echoed back in an error. */
  http: { ok: 200, redirect: 300, badRequest: 400, unauthorized: 401, forbidden: 403, notFound: 404 },
  keyEchoChars: 40,
  /** Characters kept of the title and of the description put in the message box (the rest is cut with a note). */
  maxSummaryChars: 300,
  maxDescriptionChars: 8_000,
  /** The sealed token and the other fields are limited so a paste mistake is refused early. */
  maxTokenChars: 512,
  maxEmailChars: 254,
  maxSiteChars: 200,
  /** `gh pr view` in the chat's folder: how long to wait, how long an answer is reused, how often an open chat asks again. */
  gh: { timeoutMs: 8_000, cacheMs: 60_000, pollMs: 90_000, maxBufferBytes: 1_000_000, binary: 'gh', fields: 'number,state,statusCheckRollup,url,isDraft' },
  copy: {
    cardTitle: 'Jira',
    cardIntro: 'Read-only. With a Jira site, your email and an API token, a ticket key typed in New chat loads its title and description into the message box, and the chat keeps the key beside its name. IDX never writes to Jira.',
    site: 'Site',
    sitePlaceholder: 'https://your-team.atlassian.net',
    email: 'Email',
    emailPlaceholder: 'you@example.com',
    token: 'API token',
    tokenPlaceholder: 'Paste a Jira API token',
    tokenHelp: 'Create one at id.atlassian.com ▸ Security ▸ API tokens.',
    save: 'Save',
    saving: 'Saving…',
    remove: 'Remove Jira',
    connected: (site: string, email: string): string => `Connected: ${email} at ${site}`,
    notConnected: 'Not connected.',
    switchOff: 'Turn on Settings ▸ Labs ▸ Jira and PR beside the chat to use this.',
    badSite: 'The site must be an https address, like https://your-team.atlassian.net.',
    badEmail: 'Enter the email of your Atlassian account.',
    badToken: 'Paste the API token.',
    locked: 'The saved-keys store is not unlocked. Try again after macOS lets IDX read its key.',
    /** One line per credential: where it lives. */
    whereLines: [
      'Jira API token: sealed (AES-256-GCM) in IDX\'s own database, key in the macOS Keychain. It is sent only to your Jira site, as the sign-in header of a read request, and never logged.',
      'GitHub: not stored by IDX. Pull requests are read by running your own `gh` agent in the chat\'s folder, with the sign-in `gh` already has.',
    ] as readonly string[],
    loadTicket: (key: string): string => `Load ${key} from Jira`,
    loadTicketHelp: 'Reads the title and description (read-only) and puts them in the message box. Nothing is sent.',
    loading: (key: string): string => `Loading ${key}…`,
    notConfigured: 'Add your Jira site, email and token in Settings ▸ Connections to load tickets.',
    openSettings: 'Open Connections',
    failed: (key: string, why: string): string => `Couldn't load ${key}: ${why}`,
    chipHelp: (key: string, summary: string | null): string => (summary ? `${key}: ${summary}\nOpen the ticket in your browser` : `Open ${key} in your browser`),
    prChip: (n: number): string => `PR #${n}`,
    prHelp: (n: number, state: string, checks: string): string => `Pull request #${n} (${state}). Checks: ${checks}. Open it in your browser.`,
    checks: { passing: 'passing', failing: 'failing', pending: 'running', none: 'none' } as const,
    states: { OPEN: 'open', MERGED: 'merged', CLOSED: 'closed' } as const,
    draft: 'draft',
    descriptionCut: '[…description shortened]',
    noDescription: '(no description)',
    reasons: {
      notConnected: 'Jira is not set up yet',
      off: 'the Jira switch is off',
      notFound: 'no such ticket, or you cannot see it',
      auth: 'Jira did not accept the email and token',
      site: 'the Jira site did not answer',
      timeout: 'Jira took too long',
      redirect: 'the site address redirected somewhere else; check it',
      locked: 'the saved-keys store is locked',
      other: 'Jira answered with an error',
    } as const,
  },
} as const;

export type JiraFailure = keyof typeof JIRA_LINKS.copy.reasons;
