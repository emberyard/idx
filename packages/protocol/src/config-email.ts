/**
 * IDX-933: the email system. Every email IDX sends (or its release tooling sends) is built from one template kit (`./email`), so they
 * share a type scale, the app's colours (light and dark), the same header and footer, and a plain-text part that reads well on its own.
 * Its own file, not config.ts, so other work on config does not collide with it. Browser-safe: no node built-ins. No personal data here:
 * the sending domain and the address are the person's own settings.
 */
import { PRODUCT_NAME } from './config.js';
import { BYPASS_HELD, type HeldCategory } from './config-bypass.js';

/** Who an email is from, by purpose: an inbox can filter by sender (Alerts loud, Activity calm, Releases product news). */
export type EmailPurpose = 'alerts' | 'activity' | 'releases';
/** How loud an email is: urgent (act now if this was not intended), notable (worth a look), routine (for the record), good (done, all fine). */
export type EmailTier = 'urgent' | 'notable' | 'routine' | 'good';
/** Can what ran be undone, as far as IDX knows. */
export type UndoVerdict = 'yes' | 'partly' | 'no' | 'unknown';

/**
 * Colours, from the app's own tokens (`@idx/tokens`, converted to hex and flattened onto the card: email clients have no oklch, no alpha
 * and no color-mix). A renderer test keeps them in step with the app. Light is what Gmail shows (it ignores dark-mode CSS and inverts
 * by itself); dark is for Apple Mail, iOS Mail and Outlook.com, which honour `prefers-color-scheme` / `[data-ogsc]`.
 */
export const EMAIL_COLORS = {
  light: {
    page: '#f7f5f1', card: '#ffffff', ink: '#282622', strong: '#181612', muted: '#636059', subtle: '#66635c',
    border: '#d8d4cc', rule: '#ebe7e0', well: '#f5f2ec', wellBorder: '#e2ddd4', wellInk: '#282622',
    button: '#282622', buttonInk: '#fbfaf7', link: '#265878',
    urgent: '#b31124', urgentBar: '#cc2538', urgentSurface: '#fbeeef',
    notable: '#8f4700', notableBar: '#b65e00', notableSurface: '#fdf4ea',
    good: '#006731', goodBar: '#3a8753', goodSurface: '#eef6f0',
    routine: '#66635c', routineBar: '#d8d4cc', routineSurface: '#f8f5f1',
  },
  dark: {
    page: '#161514', card: '#1c1b1a', ink: '#eceae6', strong: '#fcfcfb', muted: '#a9a59e', subtle: '#a9a59e',
    border: '#f1eee7', rule: '#363532', well: '#1f1e1c', wellBorder: '#3a3936', wellInk: '#eae7e2',
    button: '#e8e4dd', buttonInk: '#181612', link: '#95c4e7',
    urgent: '#fda1a0', urgentBar: '#cc323e', urgentSurface: '#412a29',
    notable: '#fac787', notableBar: '#f8ab4f', notableSurface: '#3b342a',
    good: '#8cd9a1', goodBar: '#7cc08f', goodSurface: '#303a30',
    routine: '#c1bdb6', routineBar: '#403f3c', routineSurface: '#2f2e2b',
  },
} as const;
export type EmailColor = keyof typeof EMAIL_COLORS.light;

export const EMAIL = {
  /** Sender names by purpose. The address is `<local>@<the person's sending domain>`; each can be overridden in Settings (and reset). */
  senders: {
    alerts: { name: `${PRODUCT_NAME} Alerts`, local: 'alerts' },
    activity: { name: `${PRODUCT_NAME} Activity`, local: 'activity' },
    releases: { name: `${PRODUCT_NAME} Releases`, local: 'releases' },
  } as Readonly<Record<EmailPurpose, { name: string; local: string }>>,
  /** With no sending domain: Resend's shared test sender (it only delivers to the Resend account's own address). */
  testSenderAddress: BYPASS_HELD.notice.defaultFrom,
  /**
   * How loud each Bypass kind is. Urgent = it cannot be taken back from this Mac, it is public, or it costs money: its own email at once.
   * Notable = worth knowing: it goes in the Activity email (at most one every few minutes).
   */
  tierOf: {
    secret: 'urgent', 'force-push': 'urgent', spend: 'urgent', 'delete-outside': 'urgent', 'remote-delete': 'urgent', publish: 'urgent',
    system: 'notable', guardrail: 'notable', 'write-outside': 'notable', 'pipe-to-shell': 'notable', download: 'notable', 'app-data': 'notable', 'always-ask': 'notable',
  } as Readonly<Record<HeldCategory, 'urgent' | 'notable'>>,
  /** Where the host remembers which version's release email it handled last (in its data folder). */
  releaseSeenFile: 'email-release-seen.txt',
  /** Gmail cuts a message after 102 KB ("[Message clipped]"); stay well under it. */
  maxHtmlBytes: 90_000,
  /** Characters of one command shown in full (longer: the start, and a line saying how much more the chat has). */
  commandChars: 6_000,
  /** Items in an Activity email that get the full card; the rest are one line each. */
  fullItems: 6,
  /** Items listed at all in one email (the rest are counted). */
  maxItems: 40,
  /** The agent's own words shown under Why: this many characters, at most this many lines. */
  saidChars: 320,
  saidLines: 3,
  /** Recent messages read to find the agent's last words. */
  scanMessages: 40,
  /** Paths and hosts listed under What it touched. */
  maxTargets: 6,
  /**
   * IDX-957: when the non-Bypass emails (chat finished or failed, usage limit, new version) go out. Meant to never spam: quiet while the app is in front,
   * short runs are not news, results that land together become one email, one per chat per kind for a while, and a cap per day.
   */
  events: {
    /** Results that land within this window leave as one email. */
    batchMs: 90_000,
    /** A question or command still unanswered after this long, with you away from the Mac, gets one email. */
    waitingMs: 5 * 60_000,
    /** A chat that ran shorter than this is not "left running": no email. */
    minRunMs: 120_000,
    /** At most one email per chat per kind (finished / failed) in this time. */
    perChatGapMs: 30 * 60_000,
    /** At most one usage-limit email per account and window in this time. */
    limitGapMs: 6 * 3_600_000,
    /** A usage-limit reset further away than this is the weekly window; nearer is the 5-hour one. */
    weeklyAfterMs: 24 * 3_600_000,
    /** Event emails per local day, all kinds. The rest are dropped (and logged once). */
    dailyCap: 12,
    /** Chats listed in one grouped email (the rest are counted). */
    digestItems: 12,
  },
  copy: {
    footerWhy: (what: string) => `You get this because ${what}.`,
    settingsBypass: 'Settings ▸ Notifications ▸ Email',
    footerChange: (where: string) => `Change what ${PRODUCT_NAME} emails you about in ${where}.`,
    sample: 'Sample email with example data.',
    open: 'Open the chat',
    openHint: 'Stop the chat or switch it to Ask from there.',
    noLink: (product: string) => `Open ${product} on your Mac to see the chat. Turn on the phone app in Settings ▸ Phone to get a link here.`,
    sections: { ran: 'What ran', why: 'Why', touched: 'What it touched', cost: 'Cost', undo: 'How to undo', now: 'Now' },
    hidden: (n: number) => `${n} secret-looking ${n === 1 ? 'value' : 'values'} hidden`,
    longCommand: (shown: number, total: number) => `Showing ${shown.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} characters. The chat has the whole command.`,
    agentSaid: 'Last thing it said',
    stated: 'Its reason',
    noReason: 'The agent gave no reason for this step.',
    undoVerdict: { yes: 'Can be undone', partly: 'Partly undoable', no: 'Cannot be undone', unknown: 'No undo known' } as Readonly<Record<UndoVerdict, string>>,
    statusNow: {
      working: 'Still working', needs_you: 'Needs you', done: 'Finished', error: 'Failed', idle: 'Nothing running', gone: 'Chat closed',
    } as Readonly<Record<string, string>>,
    /** Settings ▸ Notifications ▸ Email. */
    settings: {
      domainLabel: 'Sending domain',
      domainHelp: 'A domain you verified at Resend. Each kind of email then comes from its own address on it, so your inbox can sort them. Empty = Resend’s test sender (it only reaches your own Resend address).',
      domainPlaceholder: 'example.com',
      senderLabel: { alerts: 'Alerts come from', activity: 'Activity comes from', releases: 'Releases come from' } as Readonly<Record<EmailPurpose, string>>,
      senderHelp: { alerts: 'Risky actions that cannot be taken back, failed chats, a usage limit reached.', activity: 'What Run without asking ran, at most one email every 10 minutes.', releases: 'New versions.' } as Readonly<Record<EmailPurpose, string>>,
      reset: 'Reset',
      invalidAddress: 'Enter an email address.',
      eventsTitle: 'Which emails to send',
      switches: {
        chatFinished: { label: 'A chat finished', help: 'After a chat you left running finishes. Not while IDX is in front, not for short chats, grouped when several finish together.' },
        chatFailed: { label: 'A chat stopped and needs you', help: 'It stopped with an error, or waits for your answer while you are away. Grouped, with a daily cap.' },
        usageLimit: { label: 'A usage limit is reached', help: 'At most one email per account and window every few hours.' },
        release: { label: 'A new version is installed', help: 'One email with what is new, the first time this Mac runs it.' },
      },
      saidLabel: 'Quote what the agent said',
      saidHelp: 'Emails show the agent’s last few lines under Why. Off = only its reason for the command.',
    },
    ranBecause: 'Ran without asking.',
    ifMeant: 'If you meant this, there is nothing to do.',
    actNow: 'Act now if you did not mean this: it cannot be undone.',
    onMac: 'Run on your Mac:',
    toInspect: 'To see what it does (this only reads):',
    ifNotMeant: 'If you did not mean this, act now: it cannot be undone.',
    statusSentence: (cli: string, status: string, at: string): string => ({
      working: `${cli} is still working (${at}).`, needs_you: `${cli} needs you (${at}).`, done: `${cli} has finished (${at}).`,
      error: `${cli} stopped with an error (${at}).`, idle: `${cli} is idle (${at}).`, gone: 'The chat is closed.',
    } as Record<string, string>)[status] ?? '',
  },
} as const;

/** The effective sender for a purpose: the person's override, else `Name <local@domain>`, else Resend's test sender. */
export function emailSender(purpose: EmailPurpose, opts: { domain?: string | undefined; overrides?: Partial<Record<EmailPurpose, string | undefined>> | undefined }): string {
  const own = opts.overrides?.[purpose]?.trim();
  if (own) return own;
  const s = EMAIL.senders[purpose];
  const domain = cleanDomain(opts.domain);
  return domain ? `${s.name} <${s.local}@${domain}>` : `${s.name} <${EMAIL.testSenderAddress}>`;
}

/** `Example.com`, `@example.com`, `me@example.com`, `Me <me@example.com>` and ` example.com/ ` all mean example.com; anything else is no domain. */
export function cleanDomain(raw: string | undefined): string {
  const t = (raw ?? '').trim().toLowerCase().replace(/^.*@/, '').replace(/[>\s/]+$/, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(t) ? t : '';
}
