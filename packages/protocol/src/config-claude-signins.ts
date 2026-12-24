/**
 * IDX-1340: a Claude sign-in that is already on this Mac and that IDX can use as an account. It finds candidates by folder name and the
 * names of the entries inside them. It never opens a file and never touches the Keychain.
 *
 * How Claude Code lays these out (read 22 Nov 2026):
 * - code.claude.com/docs/en/authentication, "Credential management": on macOS the login is kept in the Keychain. The entry is keyed to
 *   `CLAUDE_CONFIG_DIR` when that is set. When the Keychain refuses a write, the login goes to a hidden file in that folder instead.
 * - The installed CLI 2.1.330 also reads `CLAUDE_SECURESTORAGE_CONFIG_DIR`. When it is set and not empty, the Keychain entry name becomes
 *   "Claude Code-credentials-<first 8 hex of sha256(that path)>", whatever `CLAUDE_CONFIG_DIR` says. That path is also where the
 *   saved-login fallback file is written. Settings, chats and memory files still come from the config folder (by default `~/.claude`).
 *   The public variables page does not list `CLAUDE_SECURESTORAGE_CONFIG_DIR`, so it is the CLI's own behaviour rather than a documented setting.
 * - The entry name is a hash of the path string, so IDX stores the path exactly as a shell writes it: `~` expanded, no trailing slash, and
 *   links not resolved.
 *
 * A slot folder holds either nothing (the login is in the Keychain) or a hidden file or two (the fallback login, Finder's own file), never a folder. A folder with the parts of a config folder
 * is offered as its own Claude folder (the existing "Use an existing folder" account), not as a slot.
 */
export const CLAUDE_SIGNINS = {
  /** `~/.claude-<name>`. `<name>` becomes the suggested label. */
  namePattern: /^\.claude-([A-Za-z0-9][A-Za-z0-9._-]{0,63})$/,
  /** A slot folder holds at most this many entries, all hidden files (the CLI's fallback login file, Finder's own). Never opened. */
  slotMaxFiles: 2,
  /** A config folder has `projects` plus one of these (names only). */
  configNeeds: 'projects',
  configAlso: ['.claude.json', 'settings.json'] as readonly string[],
  /** The most folders listed. */
  max: 20,
  env: 'CLAUDE_SECURESTORAGE_CONFIG_DIR',
  /** The account kind a Keychain slot is added as. */
  kind: 'claude-keychain' as const,
  copy: {
    heading: 'Use a sign-in already on this Mac',
    /** The three short choices of "Where its sign-in lives" when this one is offered (three long ones do not fit the dialog). */
    sources: { new: 'New sign-in', onMac: 'Already on this Mac', existing: 'Existing folder' },
    intro: 'Claude sign-ins this Mac already keeps in a Keychain slot or a folder of their own. Only folder names are looked at, never what is in them.',
    find: 'Look for sign-ins',
    looking: 'Looking…',
    none: 'No other Claude sign-in in your home folder.',
    slot: 'Keychain slot',
    config: 'Its own Claude folder',
    added: (label: string): string => `Already added as ${label}`,
    shared: 'It shares your Claude folder, so chats, memory files and settings are the same for both accounts.',
    typeLabel: 'Or type a slot folder',
    typeHint: 'The folder your second Claude account uses for its saved sign-in, for example ~/.claude-work.',
    curiousLabel: 'For the curious',
    curious: 'This is the folder set as CLAUDE_SECURESTORAGE_CONFIG_DIR.',
    /** The Details line of the Add account dialog on "Already on this Mac". */
    detailsSlot: 'A sign-in already on this Mac. It shares your Claude folder, so chats, memory files and settings are the same for both accounts.',
    detailsConfig: 'A sign-in already on this Mac, in a Claude folder of its own. It keeps its own chats, memory files and settings there.',
    detailsNone: 'A sign-in already on this Mac. Pick it below.',
    use: 'Use this',
    picked: (path: string): string => `Picked ${path}`,
    checking: 'Checking the folder…',
    exists: 'The folder exists.',
    missing: 'There is no folder here.',
    notFolder: 'This is a file, not a folder.',
    isLink: 'This is a link. Type the folder itself.',
    empty: 'It is empty, so its sign-in is in the Keychain.',
    fallback: 'It holds only the saved sign-in file.',
    looksConfig: 'It looks like a Claude folder of its own. Use it as its own folder instead.',
    looksOther: 'It holds other files, so it may not be a Keychain slot.',
    isDefault: 'That is your own Claude folder. Your own setup already uses it.',
    taken: (label: string): string => `${label} already uses this.`,
    free: 'No other account uses it.',
    afterAdd: 'Checking the sign-in…',
    signedIn: 'Signed in.',
    notSignedIn: 'Not signed in yet. Use Sign in on the account.',
    firstRunHeading: 'Claude sign-ins on this Mac',
    firstRunLine: (n: number): string => (n === 1 ? 'One more Claude sign-in is on this Mac. Add it to use it in chats.' : `${n} more Claude sign-ins are on this Mac. Add them to use them in chats.`),
    add: 'Add',
    addAs: (label: string): string => `Add as ${label}`,
  },
} as const;

export type ClaudeSignInKind = 'slot' | 'config';

/** What a folder's entries say it is, or null when it is neither. Names and file-or-folder only; nothing is opened. */
export function classifyClaudeFolder(entries: ReadonlyArray<{ name: string; dir: boolean }>): ClaudeSignInKind | null {
  const S = CLAUDE_SIGNINS;
  const names = entries.map((e) => e.name);
  if (names.includes(S.configNeeds) && names.some((n) => S.configAlso.includes(n))) return 'config';
  if (entries.length <= S.slotMaxFiles && entries.every((e) => !e.dir && e.name.startsWith('.'))) return 'slot';
  return null;
}

/** The suggested label for a folder (`~/.claude-work` → "work"), or null when the name is not a candidate. */
export function claudeSignInName(folderName: string): string | null {
  const m = CLAUDE_SIGNINS.namePattern.exec(folderName);
  return m?.[1] ?? null;
}
