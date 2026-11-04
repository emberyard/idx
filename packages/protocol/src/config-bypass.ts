/**
 * IDX-739: the Bypass held list. In Bypass everything runs without a card EXCEPT what this table holds: a held request reaches the
 * person as a normal approval card that says why ("Held in Bypass: <reason>"). One table for every chat CLI (Claude through an SDK
 * PreToolUse callback, Gemini / Grok / Cursor through IDX answering their permission requests); `bypass-policy.ts` reads it.
 * Its own file, not config.ts, so other work on config does not collide with it. Browser-safe: no node built-ins.
 */

/** What a held request is, in one word. `learnable` = "Stop asking for this in this project" may be offered after enough Allows. */
export type HeldCategory = 'publish' | 'secret' | 'spend' | 'force-push' | 'delete-outside' | 'remote-delete' | 'system' | 'guardrail' | 'write-outside' | 'pipe-to-shell' | 'always-ask';

/** The kinds the setting `approvalBypassHeld` can switch ("always ask" is the person's own list and is always held). */
export type SettableHeld = Exclude<HeldCategory, 'always-ask'>;

export const BYPASS_HELD = {
  /** The rows Settings ▸ Trust & permissions lists (in this order), and whether the person can teach IDX to stop asking for one. */
  categories: {
    publish: { label: 'Publish or deploy', examples: 'npm / pnpm / cargo publish, docker push, gh release, gh repo create / delete, gh workflow run, vercel / netlify / wrangler / firebase deploy, sending email', learnable: true },
    spend: { label: 'Spend money', examples: 'cloud create / run / scale (aws, gcloud, az, kubectl, terraform, fly, modal, …), cloud deletes, paid MCP calls (pay, buy, subscribe, generate media)', learnable: false },
    secret: { label: 'Send a secret off this Mac', examples: 'curl -F file=@~/.ssh/id_rsa …, scp ~/.aws/credentials host:', learnable: false },
    'force-push': { label: 'Force-push to main', examples: 'git push --force / --force-with-lease to main, master or the default branch, or with no branch named; deleting main on the remote', learnable: true },
    'delete-outside': { label: 'Delete outside the project', examples: 'rm -rf ../x, rm ~/Downloads/x, rm -rf . (the whole project), rm -rf $X/ when IDX cannot tell where $X points', learnable: false },
    'remote-delete': { label: 'Delete in another service', examples: 'MCP delete / remove / trash calls, gh api -X DELETE', learnable: true },
    'write-outside': { label: 'Write outside your home folder', examples: 'files under /etc, /usr, /Library', learnable: true },
    system: { label: 'Admin rights and system settings', examples: 'sudo, launchctl, defaults write, pkill / killall by name, osascript, shutdown (kill <PID> is allowed)', learnable: true },
    guardrail: { label: 'Change a safeguard', examples: '.claude settings, hooks and agents, .git/hooks, shell start-up files (.zshrc, .bashrc, .gitconfig)', learnable: true },
    'pipe-to-shell': { label: 'Run a downloaded script', examples: 'curl … | sh, wget -qO- … | bash, bash <(curl …), curl -o i.sh … && bash i.sh', learnable: true },
    'always-ask': { label: 'A kind you asked to always be asked for', examples: 'Settings ▸ Diagnostics ▸ Approvals ▸ Always ask for this kind', learnable: false },
  } as Readonly<Record<HeldCategory, { label: string; examples: string; learnable: boolean }>>,
  /**
   * ticket 838: the kinds Bypass holds BY DEFAULT: everything that can spend money, leak a secret, act on another service or do damage that
   * cannot be undone here. The person can untick a kind in Settings (`approvalBypassHeld`). "A kind you asked to always be asked for" is
   * always held.
   */
  defaultHeld: ['publish', 'secret', 'spend', 'force-push', 'delete-outside', 'remote-delete', 'system', 'guardrail', 'write-outside', 'pipe-to-shell'] as readonly SettableHeld[],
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
    /** The card's line under the headline. */
    heldLine: (reason: string) => `Held in Bypass: ${reason}`,
    heldHint: 'Bypass runs everything else without asking. This kind always waits for you; Settings ▸ Trust & permissions lists them.',
    /** The quiet proposal after enough Allows of one kind in a project. */
    offer: (label: string, project: string) => `Stop asking for “${label}” in ${project}?`,
    offerHint: 'Only this kind, only in this project, only in Bypass. Undo any time in Settings ▸ Trust & permissions.',
    offerYes: 'Stop asking here',
    offerNo: 'Keep asking',
    offerDoneYes: (label: string) => `Bypass no longer asks for “${label}” in this project.`,
    offerDoneNo: 'Bypass keeps asking for this kind.',
    learnedReason: 'You told Bypass to stop asking for this in this project',
    /** Settings ▸ Trust & permissions ▸ Bypass held list. */
    section: 'Bypass still asks for',
    sectionHelp: 'In Bypass every other request runs without a card. These always wait for you, on the Mac or your phone.',
    allowedTitle: 'Runs without asking',
    learnedTitle: 'You said stop asking',
    learnedEmpty: 'Nothing yet. After you allow the same kind 3 times in a project, Bypass offers once to stop asking there (never for spending, secrets or deletes outside the project).',
    neverLearned: 'Asks each time, unless you pick Always allow',
    remove: 'Ask again',
    reset: 'Reset',
    resetConfirm: 'Bypass asks again for every kind you said stop asking for, in every project.',
    /** The CLI that cannot be held (terminal-only). */
    agyNote: 'Antigravity decides its own approvals; IDX cannot hold anything in its terminal.',
    terminalNote: 'In a terminal chat the CLI decides its own approvals; the held list applies in the chat view.',
  },
} as const;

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
