/**
 * IDX-739 / IDX-916: what Bypass does with risky requests. IDX-916 (4 Nov 2026): Bypass never asks and never blocks. A risky kind
 * runs and the person is told (a line in the chat, a phone alert, an email when set up) with how to undo it where that is possible.
 * A kind set to "Hold and ask" in Settings waits for the person as a normal approval card that says why ("Held in Bypass: <reason>").
 * One table for every chat CLI (Claude through an SDK PreToolUse callback, Gemini / Grok / Cursor through IDX answering their
 * permission requests); `bypass-policy.ts` reads it. Its own file, not config.ts, so other work on config does not collide with it.
 * Browser-safe: no node built-ins.
 */

/** What a held request is, in one word. `learnable` = "Stop asking for this in this project" may be offered after enough Allows. */
export type HeldCategory = 'publish' | 'secret' | 'spend' | 'force-push' | 'delete-outside' | 'remote-delete' | 'system' | 'guardrail' | 'write-outside' | 'pipe-to-shell' | 'download' | 'always-ask';

/** The kinds the setting `approvalBypassHeld` can switch ("always ask" is the person's own list and is always held). */
export type SettableHeld = Exclude<HeldCategory, 'always-ask'>;

export const BYPASS_HELD = {
  /** The rows Settings ▸ Trust & permissions lists (in this order), and whether the person can teach IDX to stop asking for one. */
  categories: {
    publish: { label: 'Publish or deploy', examples: 'npm publish, docker push, gh release, or a deploy', learnable: true },
    spend: { label: 'Spend money', examples: 'creating or scaling a cloud resource, or a paid call', learnable: false },
    secret: { label: 'Send a secret off this Mac', examples: 'a key file sent with curl or scp', learnable: false },
    'force-push': { label: 'Force-push to main', examples: 'git push --force to main, master, or the default branch', learnable: true },
    'delete-outside': { label: 'Delete outside the project', examples: 'a delete outside this folder, including the whole project', learnable: false },
    'remote-delete': { label: 'Delete in another service', examples: 'a delete or trash call in another service', learnable: true },
    'write-outside': { label: 'Write outside your home folder', examples: 'files under /etc, /usr, or /Library', learnable: true },
    system: { label: 'Admin rights and system settings', examples: 'sudo, system settings, or shutdown. A kill by number is allowed.', learnable: true },
    guardrail: { label: 'Change a safeguard', examples: 'hooks, agent files, or a shell start-up file', learnable: true },
    'pipe-to-shell': { label: 'Run a downloaded script', examples: 'a download piped into a shell', learnable: true },
    download: { label: 'Download a model', examples: 'ollama pull', learnable: true },
    'always-ask': { label: 'A kind you asked to always be asked for', examples: 'Settings ▸ Diagnostics ▸ Approvals ▸ Always ask for this kind', learnable: false },
  } as Readonly<Record<HeldCategory, { label: string; examples: string; learnable: boolean }>>,
  /**
   * IDX-916: the kinds Bypass holds BY DEFAULT: none. Every risky kind runs and the person is told. A kind the person sets to "Hold and
   * ask" (`approvalBypassHeld`) waits for them. "A kind you asked to always be asked for" (their own rule) is always held.
   */
  defaultHeld: [] as readonly SettableHeld[],
  /** IDX-916: the order of the per-kind rows in Settings ▸ Trust & permissions ▸ Bypass (the five that cost the most first). */
  rowOrder: ['publish', 'secret', 'force-push', 'delete-outside', 'spend', 'remote-delete', 'system', 'guardrail', 'write-outside', 'pipe-to-shell', 'download'] as readonly SettableHeld[],
  /** IDX-1165 (wave 4): the 11 kinds grouped by how bad a surprise is, in the order Settings ▸ Trust lists them. The order within a group is `rowOrder`'s. */
  groups: [
    { id: 'money', label: 'Money and secrets', kinds: ['spend', 'secret', 'publish'] },
    { id: 'undo', label: 'Can’t undo', kinds: ['force-push', 'remote-delete', 'delete-outside'] },
    { id: 'outside', label: 'Reaches outside', kinds: ['write-outside', 'system', 'guardrail', 'pipe-to-shell', 'download'] },
  ] as readonly { id: string; label: string; kinds: readonly SettableHeld[] }[],
  /** IDX-916: how to undo each kind after it ran, in plain words (the notice and the email say it). Empty = nothing IDX can suggest. */
  undo: {
    publish: 'If it was a mistake, unpublish or deprecate the version (npm unpublish / npm deprecate, gh release delete).',
    secret: 'Treat the key as leaked: rotate it at its provider.',
    spend: 'Stop it at the provider if you did not want it; your provider budget cap is the real limit.',
    'force-push': 'The overwritten commits are still in the reflog of the Mac that pushed (git reflog), and can be pushed back.',
    // IDX-933: rm skips the Trash (the old line sent people to look there).
    'delete-outside': 'rm skips the Trash and IDX keeps no copy of files outside the project; only a backup (such as Time Machine) can bring them back.',
    'remote-delete': 'Deleted in the other service; restore it there if it keeps a bin.',
    system: '',
    guardrail: 'Settings ▸ Files changed lists the safeguard files IDX saw change.',
    'write-outside': '',
    'pipe-to-shell': '',
    download: 'Delete the model if you did not want it (ollama rm <name>).',
    'always-ask': '',
  } as Readonly<Record<HeldCategory, string>>,
  /** IDX-916: how notices are batched so a busy chat never floods the phone or the inbox. */
  notice: {
    /** Notices that arrive within this window go out together (one phone alert per chat, one email). */
    batchMs: 60_000,
    /** At most one email this often; notices in between wait for the next one. */
    emailGapMs: 10 * 60_000,
    /** Lines in one email (the rest are counted: "and 4 more"). */
    maxLines: 25,
    /** Characters of a command shown in a notice. */
    commandChars: 400,
    /** Notices kept for Settings ▸ Diagnostics ▸ What Bypass did. */
    logMax: 200,
    /** The email's sender when the person set none: Resend's shared test sender (it only delivers to the Resend account's own address). */
    defaultFrom: 'onboarding@resend.dev',
    /** Resend's send endpoint (the same provider the old app used) and the key's environment variable. */
    resendUrl: 'https://api.resend.com/emails',
    keyEnv: 'RESEND_API_KEY',
    sendTimeoutMs: 10_000,
  },
  /** What stays allowed in Bypass, for the Settings list (plain words). */
  allowedExamples: 'Everything else: reads, edits and deletes inside the project, builds and tests, installs, local git, pushing a feature branch (also with --force), gh pr create / merge / comment, curl, ssh, MCP reads and writes, kill <PID>.',
  /** A force-push (or remote branch delete) to one of these is held; any other named branch is allowed. */
  protectedBranches: ['main', 'master', 'trunk', 'develop', 'production', 'prod', 'HEAD'] as readonly string[],
  /** Deploy CLIs: held unless the first positional word is one of these (local or read-only work). */
  deployClis: ['vercel', 'netlify', 'wrangler', 'firebase', 'heroku', 'railway', 'surge', 'now'] as readonly string[],
  deployReadSubs: ['dev', 'whoami', 'login', 'logout', 'ls', 'list', 'logs', 'log', 'inspect', 'status', 'info', 'help', 'version', 'env', 'pull', 'link', 'serve', 'emulators:start', 'emulators:exec', 'tail', 'init', 'build', 'types', 'open', 'projects', 'teams'] as readonly string[],
  /**
   * IDX-859: a `curl -X DELETE` to one of these is the person tearing down their own paid sandbox (it saves money), never "delete in
   * another service". Each word that looks like a URL on the command must match one (source strings, tested as RegExp).
   */
  teardownUrls: ['^https://app\\.daytona\\.io/api/sandbox/[\\w${}-]+(\\?[\\w=&.-]*)?$'] as readonly string[],
  /** IDX-916: a POST to one of these creates paid compute (no CLI involved), so it is "Spend money". */
  spendUrls: ['^https://app\\.daytona\\.io/api/sandbox/?(\\?.*)?$', '^https://api\\.runpod\\.io/', '^https://cloud\\.lambdalabs\\.com/api/v1/instance-operations/launch'] as readonly string[],
  /**
   * IDX-916: a credential sent only to its own service is the person using it, not a leak (no notice). `path` matches the file,
   * `hosts` every web host on the line (loopback is always fine). Anything else that reads a credential and sends data is reported.
   */
  credentialHosts: [
    { name: 'Atlassian token', path: '/\\.atlassian-token$', hosts: '(^|\\.)atlassian\\.(net|com)$' },
    { name: 'Hugging Face token', path: '/\\.cache/huggingface/|/\\.huggingface/', hosts: '(^|\\.)(huggingface\\.co|hf\\.co)$' },
    { name: 'GitHub CLI login', path: '/\\.config/gh/', hosts: '(^|\\.)github(usercontent)?\\.com$' },
    { name: 'AWS credentials', path: '/\\.aws/', hosts: '(^|\\.)amazonaws\\.com$' },
    { name: 'Google Cloud credentials', path: '/\\.config/gcloud/', hosts: '(^|\\.)googleapis\\.com$' },
  ] as readonly { name: string; path: string; hosts: string }[],
  /** IDX-916: task-runner script names that publish or deploy (`make release`, `npm run deploy`, `pnpm ship`). */
  releaseScripts: '^(release|publish|deploy|ship)([:_-].*)?$',
  /** IDX-916: global git settings that run code or redirect pushes (`git config --global <key> …` is "Change a safeguard"). */
  gitGlobalGuarded: '^(core\\.(hookspath|sshcommand|fsmonitor|pager|editor|askpass)|credential\\.|alias\\.|include\\.|includeif\\.|url\\.|http\\.proxy|https\\.proxy)',
  /** `gh <group> <action>` that are held; `*` = every action except `ghReadActions`. */
  ghHeld: { release: '*', repo: ['create', 'delete', 'archive', 'unarchive', 'rename', 'transfer'], workflow: ['run', 'enable', 'disable'] } as Readonly<Record<string, '*' | readonly string[]>>,
  ghReadActions: ['view', 'list', 'ls', 'download', 'status', '--help', '-h', 'help'] as readonly string[],
  /** `gh` global flags that take a value (skipped to find the group and action). */
  ghValueFlags: ['-R', '--repo', '--hostname'] as readonly string[],
  /** `git` global options that take a value (skipped to find the sub-command). */
  gitValueFlags: ['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env'] as readonly string[],
  /** `git push` options that take a value. */
  gitPushValueFlags: ['-o', '--push-option', '--repo', '--receive-pack', '--exec'] as readonly string[],
  /** Commands of `APPROVALS.seriousCommands` (rule system.settings) that are allowed with one of these first words (they only read). */
  systemReadSubs: {
    defaults: ['read', 'read-type', 'domains', 'find', 'export', 'help'],
    launchctl: ['list', 'print', 'blame', 'version', 'help', 'print-disabled'],
    diskutil: ['list', 'info', 'activity', 'listFilesystems'],
    pmset: ['-g'],
    crontab: ['-l'],
    scutil: ['--get', '--dns', '--proxy', '-r', '--nwi'],
    csrutil: ['status'],
    spctl: ['--status', '-a', '--assess'],
    networksetup: ['-listallnetworkservices', '-listallhardwareports', '-getinfo', '-getdnsservers', '-getairportnetwork', '-listnetworkserviceorder'],
    systemsetup: ['-gettimezone', '-getcomputername', '-getremotelogin'],
  } as Readonly<Record<string, readonly string[]>>,
  /** `security` actions that change the keychain (held); every other one (find-*, dump-*, list-*) only reads. */
  keychainChange: '^(delete|add|set|import|create|unlock|lock|remove|default|login)-',
  /** MCP tool names, split on `_` / `-`: a word here holds the call. Spend is never learned. */
  mcpSpendWords: ['pay', 'charge', 'purchase', 'buy', 'subscribe', 'generate', 'transfer', 'refund', 'invoice', 'checkout', 'order', 'upscale', 'dubbing'] as readonly string[],
  mcpPublishWords: ['publish', 'deploy', 'unpublish'] as readonly string[],
  mcpDeleteWords: ['delete', 'remove', 'trash', 'destroy', 'purge', 'drop', 'archive'] as readonly string[],
  /** Shell wrappers whose `-c` string is judged as a command of its own (nested at most `maxDepth` deep). */
  shells: ['bash', 'sh', 'zsh', 'dash', 'ksh', 'fish'] as readonly string[],
  maxDepth: 4,
  /** Variables a command can name that IDX knows without running anything. */
  knownVars: ['HOME', 'PWD', 'TMPDIR'] as readonly string[],
  /** IDX-739 learning: after this many Allows of the same held kind in one project, offer once to stop asking there. */
  learnAfter: 3,
  /** A learned key is at most this long (the command head, lower-cased). */
  keyMaxChars: 96,
  /** Per project, at most this many learned keys and offered keys are kept (oldest dropped). */
  maxKeysPerProject: 50,
  copy: {
    /** The card's line under the headline (a kind set to Hold and ask). */
    heldLine: (reason: string) => `Held in Bypass: ${reason}`,
    heldHint: 'You set this kind to Hold and ask. Settings ▸ Trust & permissions ▸ Bypass changes it back to Tell me.',
    /** The quiet proposal after enough Allows of one kind in a project. */
    offer: (label: string, project: string) => `Stop asking for “${label}” in ${project}?`,
    offerHint: 'Only this kind, only in this project, only in Bypass. Undo any time in Settings ▸ Trust & permissions.',
    offerYes: 'Stop asking here',
    offerNo: 'Keep asking',
    offerDoneYes: (label: string) => `Bypass no longer asks for “${label}” in this project.`,
    offerDoneNo: 'Bypass keeps asking for this kind.',
    learnedReason: 'You told Bypass to stop asking for this in this project',
    /** Settings ▸ Trust & permissions ▸ Bypass. */
    section: 'Bypass',
    sectionHelp: 'These run, and IDX tells you: a line in the chat, a phone alert, and an email if you set one up. Hold and ask waits first.',
    notifyChoice: 'Tell me',
    holdChoice: 'Hold and ask',
    choiceLabel: (label: string) => `In Bypass: ${label}`,
    resetRow: 'Reset',
    resetAll: 'Reset all to Tell me',
    /** IDX-1165: Reset all makes Bypass hold less, so it asks first and names the change. */
    resetAllTitle: 'Reset all to Tell me?',
    resetAllBody: (n: number) => `Hold and ask → Tell me for ${n} ${n === 1 ? 'kind' : 'kinds'}. Bypass will run ${n === 1 ? 'it' : 'them'} and tell you instead of waiting for you.`,
    resetAllNothing: 'Every kind is already Tell me.',
    resetStopTitle: 'Ask again for every kind?',
    moreAllowed: 'What stays allowed',
    allowedTitle: 'Runs without a notice',
    learnedTitle: 'You said stop asking',
    learnedEmpty: 'Nothing yet. Only kinds set to Hold and ask can be taught here: after you allow one 3 times in a project, Bypass offers to stop asking there.',
    neverLearned: 'Asks each time, unless you pick Always allow',
    remove: 'Ask again',
    reset: 'Reset',
    resetConfirm: 'Bypass asks again for every kind you said stop asking for, in every project.',
    /** The in-chat line when a risky kind ran in Bypass. */
    ranTitle: (label: string) => `Ran in Bypass: ${label}`,
    undoLabel: 'To undo',
    /** Email. */
    emailLabel: 'Email me what Bypass ran',
    emailHelp: 'Risky actions that cannot be taken back, are public or cost money: an email right away. The rest: one Activity email at most every 10 minutes. Each shows the whole command, why, what it touched and how to undo it. Uses your Resend key (RESEND_API_KEY in IDX’s environment, or a key file). Empty = no email.',
    emailPlaceholder: 'you@example.com',
    emailKeyFileLabel: 'Resend key file',
    emailKeyFileHelp: 'Optional: a file with a line RESEND_API_KEY=… (read when an email goes out, never shown or stored by IDX).',
    emailFromLabel: 'Send from',
    emailFromHelp: 'An address on a domain you verified at Resend. Empty = Resend’s test sender, which only reaches your own Resend address.',
    emailSave: 'Save',
    emailSubject: (n: number, kinds: string) => `IDX Bypass ran ${n} risky ${n === 1 ? 'command' : 'commands'}: ${kinds}`,
    emailIntro: 'Bypass ran these without asking, as you set it. Nothing was blocked.',
    emailMore: (n: number) => `and ${n} more (Settings ▸ Diagnostics ▸ What Bypass did)`,
    emailOpen: 'Open the chat',
    emailFooter: 'Change what Bypass tells you about in IDX ▸ Settings ▸ Trust & permissions ▸ Bypass.',
    /** Phone alert's second line (kinds only: an alert never carries commands or paths). */
    phoneLine: (labels: string) => `Ran in Bypass: ${labels}`,
    /** Diagnostics. */
    logTitle: 'What Bypass did',
    logEmpty: 'Bypass has not run anything risky yet.',
    logSent: (how: string) => `Told you: ${how}`,
    /** The CLI that cannot be told about (terminal-only). */
    agyNote: 'Antigravity decides its own approvals; IDX cannot see or report what it runs in its terminal.',
    terminalNote: 'In a terminal chat the CLI decides its own approvals; Bypass notices cover the chat view.',
  },
} as const;

/**
 * IDX-1183: how a held kind is named inside the one Bypass sentence. Order is `rowOrder`, so the sentence lists kinds
 * the way Settings lists them.
 */
export const BYPASS_ASK_PHRASE: Readonly<Record<SettableHeld, string>> = {
  publish: 'publishing',
  secret: 'sending a secret off this Mac',
  spend: 'spending',
  'force-push': 'force-pushing main',
  'delete-outside': 'deleting outside the project',
  'remote-delete': 'deleting in another service',
  system: 'using admin rights or changing system settings',
  guardrail: 'changing a safeguard',
  'write-outside': 'writing outside your home folder',
  'pipe-to-shell': 'running a downloaded script',
  download: 'downloading a model',
};

/** The sentence when the held list is empty, and the quiet link beside it. */
export const BYPASS_ASKS_NONE = 'Runs everything without asking, including publishing, spending, force-pushing main and deleting outside the project.';
export const BYPASS_ASKS_CHOOSE = 'Choose what to hold';

const joinOr = (parts: readonly string[]): string => {
  if (parts.length <= 1) return parts[0] ?? '';
  if (parts.length === 2) return `${parts[0]} or ${parts[1]}`;
  return `${parts.slice(0, -1).join(', ')} or ${parts[parts.length - 1]}`;
};

/**
 * The one sentence that says what Bypass asks for, from the kinds actually set to Hold and ask.
 * An empty list (the default) says Bypass runs those actions too. Kinds that are not held are not named.
 */
export function bypassAsksSentence(held: readonly SettableHeld[]): string {
  const on = BYPASS_HELD.rowOrder.filter((k) => held.includes(k));
  if (on.length === 0) return BYPASS_ASKS_NONE;
  return `Asks only before ${joinOr(on.map((k) => BYPASS_ASK_PHRASE[k]))}.`;
}

/** The category of a learn key (`publish:vercel deploy` → publish). */
export function heldCategoryOf(key: string): HeldCategory | undefined {
  const c = key.slice(0, key.indexOf(':'));
  return c in BYPASS_HELD.categories ? (c as HeldCategory) : undefined;
}

/** The person-facing name of a learn key: "Publish or deploy: vercel deploy". */
export function heldKeyLabel(key: string): string {
  const c = heldCategoryOf(key);
  const rest = key.slice(key.indexOf(':') + 1);
  return c ? `${BYPASS_HELD.categories[c].label}: ${rest}` : key;
}
