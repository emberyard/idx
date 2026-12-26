/**
 * IDX-660: the words and tables of the tool approval card (the "Allow once / Always allow / Deny" card). Its own file, not
 * config.ts, so other work on config does not collide with it. Browser-safe: no node built-ins.
 *
 * A shell command is split into steps (`;`, `&&`, `||`, `|`, new line) and each step gets ONE tag saying what it does.
 * The card's first line is a plain sentence built from those tags; red is used only when a step deletes or can spend money.
 */

import { WORDS } from './config.js';
import { PHONE_NATIVE } from './config-phone-native.js';
import { PHONE_V2 } from './config-phone-v2.js';

/** What one step of a command does. `unknown` = the card could not tell (never guessed up to "high risk"). */
export type StepTag = 'read' | 'manage' | 'files' | 'network' | 'runs' | 'unknown' | 'spend' | 'delete';

/** Worst first: the headline lists counts in this order. */
export const STEP_TAG_ORDER: readonly StepTag[] = ['delete', 'spend', 'files', 'network', 'runs', 'unknown', 'manage', 'read'];

export const STEP_TAGS: Readonly<Record<StepTag, {
  /** The chip beside the step. */
  label: string;
  /** "<n> <phrase>" in a mixed headline ("2 read-only", "1 deletes"). */
  count: (n: number) => string;
  /** The single-step headline: "<agent> wants to run <one>". */
  one: string;
  /** Red card (only these two). */
  danger: boolean;
  /** Hover text on the chip. */
  hint: string;
}>> = {
  read: { label: 'reads', count: (n) => `${n} read-only`, one: 'a read-only check', danger: false, hint: 'Only reads; changes nothing' },
  manage: { label: 'stops or checks', count: (n) => `${n} ${n === 1 ? 'stops or checks' : 'stop or check'} a job`, one: 'a command that stops or checks a job', danger: false, hint: 'Stops or checks one of your own jobs or processes; starts nothing new and spends nothing' },
  files: { label: 'changes files', count: (n) => `${n} ${n === 1 ? 'changes' : 'change'} files`, one: 'a command that changes files', danger: false, hint: 'Writes, moves or creates files or folders' },
  network: { label: 'network', count: (n) => `${n} ${n === 1 ? 'uses' : 'use'} the network`, one: 'a command that uses the network', danger: false, hint: 'Talks to another machine or service' },
  runs: { label: 'runs code', count: (n) => `${n} ${n === 1 ? 'runs' : 'run'} code`, one: 'a command that runs code', danger: false, hint: 'Runs a program or script; what it does depends on that program' },
  unknown: { label: 'unknown', count: (n) => `${n} unknown`, one: 'a command the app does not know', danger: false, hint: 'Not a command this card knows; read it before you allow it' },
  spend: { label: 'can spend money', count: (n) => `${n} can spend money`, one: 'a command that can spend money', danger: true, hint: 'Creates, starts or changes paid cloud resources' },
  delete: { label: 'deletes', count: (n) => `${n} ${n === 1 ? 'deletes' : 'delete'}`, one: 'a command that deletes', danger: true, hint: 'Removes files or cloud resources' },
};

/**
 * Cloud and infrastructure CLIs. `path`: how the action is found. `aws` = the first two positional words (service, action),
 * skipping global options and their values; `scan` = the first positional word (before any option) that matches a verb below.
 */
export const CLOUD_CLIS: Readonly<Record<string, { provider: string; path: 'aws' | 'scan' }>> = {
  aws: { provider: 'AWS', path: 'aws' },
  gcloud: { provider: 'Google Cloud', path: 'scan' },
  gsutil: { provider: 'Google Cloud', path: 'scan' },
  bq: { provider: 'Google Cloud', path: 'scan' },
  az: { provider: 'Azure', path: 'scan' },
  doctl: { provider: 'DigitalOcean', path: 'scan' },
  kubectl: { provider: 'Kubernetes', path: 'scan' },
  helm: { provider: 'Kubernetes', path: 'scan' },
  eksctl: { provider: 'AWS', path: 'scan' },
  terraform: { provider: 'Terraform', path: 'scan' },
  tofu: { provider: 'Terraform', path: 'scan' },
  pulumi: { provider: 'Pulumi', path: 'scan' },
  fly: { provider: 'Fly.io', path: 'scan' },
  flyctl: { provider: 'Fly.io', path: 'scan' },
  modal: { provider: 'Modal', path: 'scan' },
  stripe: { provider: 'Stripe', path: 'scan' },
  daytona: { provider: 'Daytona', path: 'scan' },
};

/** Cloud verbs (matched on the action word, `-`/`_` or the end after it). First list that matches wins: delete, read, manage, spend. */
export const CLOUD_VERBS = {
  delete: /^(delete|remove|rm|rb|terminate|destroy|deregister|release|purge|uninstall|revoke|detach|drain|cordon|disassociate|cancel)([-_]|$)/,
  /** IDX-858: stopping your own job ends spend; it never starts any. */
  manage: /^(stop)([-_]|$)/,
  spend: /^(run|create|start|launch|request|allocate|purchase|buy|deploy|apply|up|scale|put|update|modify|copy|cp|sync|mv|mb|restore|import|attach|associate|enable|disable|resize|set|add|register|invoke|submit|exec|ssh|scp|connect|rollout|replace|patch|edit|label|annotate|install|upgrade|charge|pay|transfer|refund|send|publish|push|reboot|reset|rebuild|clone|tag|untag|authorize|grant|assign|init)([-_]|$)/,
  read: /^(describe|list|ls|get|show|head|wait|lookup|search|logs|top|explain|view|inspect|info|status|whoami|version|help|plan|validate|output|history|tail|cat|print|estimate|preview|summary|test-iam-permissions|simulate)([-_]|$)/,
};

/** `aws` global options that take no value (every other `--option` before the service is assumed to take one). */
export const AWS_BOOLEAN_OPTIONS: readonly string[] = ['--debug', '--no-verify-ssl', '--no-paginate', '--no-sign-request', '--no-cli-pager', '--no-cli-auto-prompt', '--cli-auto-prompt', '--version'];

/** Commands that only read (besides `APPROVALS.readCommands`). */
export const STEP_READ_EXTRA: readonly string[] = ['ffprobe', 'sed', 'awk', 'grep', 'find', 'ps', 'top', 'lsof', 'env', 'printenv', 'git-status', 'nproc', 'sysctl', 'sw_vers', 'pgrep', 'man', 'otool', 'nm', 'strings', 'lipo', 'codesign', 'mdls', 'mdfind'];
/** Steps that print or wait only: listed, but left out of the counts and of "Always allow" (an `echo` with `>` is not one). */
export const STEP_TRIVIAL: readonly string[] = ['echo', 'printf', 'true', 'false', ':', 'sleep', 'cd', 'pwd', 'set', 'export', 'unset', 'exit', 'return', 'wait', 'disown', 'bg', 'fg', 'jobs', 'local', 'break', 'continue', 'declare', 'readonly', 'typeset'];
export const STEP_DELETE: readonly string[] = ['rm', 'rmdir', 'unlink', 'trash', 'shred', 'srm'];
export const STEP_FILES: readonly string[] = ['mkdir', 'touch', 'cp', 'mv', 'ln', 'tee', 'install', 'chmod', 'chown', 'chgrp', 'truncate', 'ditto', 'patch', 'unzip', 'zip', 'gzip', 'gunzip', 'xz', 'mktemp', 'dd', 'tar', 'ffmpeg'];
export const STEP_NETWORK: readonly string[] = ['curl', 'wget', 'ssh', 'scp', 'sftp', 'rsync', 'nc', 'ncat', 'telnet', 'ping', 'dig', 'nslookup', 'host', 'traceroute', 'gh', 'http', 'https', 'ftp'];
export const STEP_RUNS: readonly string[] = ['node', 'python', 'python3', 'bash', 'sh', 'zsh', 'ruby', 'deno', 'bun', 'npx', 'tsx', 'make', 'cargo', 'go', 'swift', 'xcodebuild', 'gradle', 'mvn', 'pytest', 'vitest', 'jest', 'tsc', 'eslint', 'prettier', 'ruff', 'mypy', 'turbo', 'nx', 'biome', 'playwright', 'maestro', 'docker', 'open', 'osascript', 'java', 'php', 'perl', 'lua', 'Rscript', 'uv', 'uvx', 'pipx'];
/** Package managers: install-like sub-commands change files, the rest run scripts. */
export const STEP_PACKAGERS: readonly string[] = ['npm', 'pnpm', 'yarn', 'pip', 'pip3', 'poetry', 'gem', 'bundle', 'brew', 'apt', 'apt-get', 'port', 'conda'];
export const STEP_PACKAGE_INSTALL: readonly string[] = ['install', 'i', 'add', 'ci', 'update', 'up', 'upgrade', 'remove', 'rm', 'uninstall', 'link', 'sync'];
/** git sub-commands by tag; any other git sub-command changes files. */
export const STEP_GIT = {
  read: ['status', 'diff', 'log', 'show', 'blame', 'describe', 'rev-parse', 'ls-files', 'shortlog', 'reflog', 'grep', 'show-ref', 'rev-list', 'name-rev', 'for-each-ref', 'ls-tree', 'cat-file', 'symbolic-ref', 'branch', 'remote', 'config', 'tag', 'stash', 'worktree'],
  network: ['push', 'pull', 'fetch', 'clone', 'ls-remote', 'submodule'],
  delete: ['clean', 'rm'],
} as const;
/** Wrappers that run the next word as the command. `sudo` adds "changes files" at least (admin rights). */
export const STEP_WRAPPERS: readonly string[] = ['env', 'time', 'nohup', 'command', 'exec', 'nice', 'caffeinate', 'timeout', 'xargs', 'sudo', 'doas'];
/** Shell keywords stripped from the front of a step inside a loop or an `if`. */
export const STEP_KEYWORDS: readonly string[] = ['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', '{', '}', 'done', 'fi', 'esac', 'time'];

/** Non-shell requests: the judge's rules that mean "deletes" or "spends" (the only red cards). MCP tools by their name. */
export const DANGER_RULES = {
  ids: ['cloud.spend', 'cloud.delete', 'delete.outside', 'delete.project', 'delete.recursive-project'] as readonly string[],
  mcpName: /(delete|remove|trash|destroy|purge|pay|charge|purchase|buy|refund|transfer|invoice|subscribe)/i,
};

/**
 * A serious request (the judge's "serious", a held line, or a delete / spend with no verdict) never has a filled Allow. The card
 * leads with Deny and says Review; Review opens a hold-to-allow. Same words and 1.2 s hold as the iPhone app (`PHONE_NATIVE`).
 */
export const SERIOUS_APPROVAL = {
  /** How long the pointer must stay down on "Hold to allow" (the same 1200 ms as the Mac tokens attention time). */
  holdMs: 1200,
  copy: {
    review: PHONE_NATIVE.needs.review,
    title: PHONE_NATIVE.approval.seriousTitle,
    hold: PHONE_NATIVE.approval.hold,
    holding: PHONE_NATIVE.approval.holding,
    holdHint: PHONE_NATIVE.approval.holdHint,
    /** The one caption line under Hold to allow (the longer hint is the button's tooltip). */
    holdCaption: 'Letting go early sends nothing',
    /** How long the hold takes, in plain words (the button's key chip uses the same Allow key). */
    holdDuration: (ms: number): string => `Hold ${(ms / 1000).toFixed(1).replace(/\.0$/, '')} s`,
    notNow: 'Not now',
  },
} as const;

export const APPROVAL_CARD = {
  /** ticket 2023: the only words a command line may use to name where a deploy goes; any other `deploy:<word>` stays "Deploy". */
  deployPlaces: ['prod', 'production', 'staging', 'preview', 'dev', 'test', 'qa'],
  /** A request card grows to its content up to this share of the thread's visible height (its padding left out); past it the middle scrolls
   *  inside the card and the answer buttons stay in view (ticket 1738: 0.55 cut a three-option question in half on a wide, short window). */
  maxShare: 1,
  /** ...but never less than this many px: room for the header, the question, two options and the answer buttons. */
  minPx: 300,
  /** ticket 1949: above the message box, the share of the window a plan card may take before its middle scrolls. */
  dockShare: 0.5,
  /** The quiet decision line in the transcript names the command, cut to this many characters. */
  decisionWhatChars: 120,
  /** Steps shown before "Show all" (and line-clamped text for a single long step). */
  collapsedSteps: 3,
  /** A single step longer than this many lines is clamped while collapsed. */
  collapsedLines: 3,
  /** ...or longer than this many characters (about three lines of a wide card). */
  collapsedChars: 360,
  /** IDX-1259: a command word up to this many characters never breaks inside (a flag stays whole); a longer one breaks anywhere. */
  wrapWordMax: 48,
  /** "Always allow a · b · c +2 more": how many patterns the button names. */
  alwaysShown: 2,
  /** A one-line command that does not fit gives up its middle but keeps this many characters of its end (Inbox row). */
  middleTailChars: 24,
  /** How long Copy says "Copied". */
  copiedMs: 1500,
  /** ticket 2023: the longest title that names both steps of a two-step line; past it the second step is only counted. */
  titleMaxChars: 48,
  /** Longest pattern shown on the button before it is cut (the full list is in its hover text). */
  alwaysPatternChars: 48,
  copy: {
    /** Name of the box that shows an option's preview. */
    previewLabel: (option: string): string => `Preview of ${option}`,
    /** An option with no preview, when other options of the question have one. */
    previewNone: 'This option has no preview.',
    /** ticket 1921: who asks, when it is a helper of the chat rather than the agent itself. */
    asker: (agent: string, worker: string | undefined): string => (worker ? `${agent} helper “${worker}”` : agent),
    /**
     * The plain-words line for a command whose every step IDX can name ("Claude wants to create the folder notes and write notes/today.md").
     * A command it cannot name keeps the count line above; nothing is guessed.
     */
    plain: {
      sentence: (agent: string, parts: readonly string[]) => `${agent} wants to ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] ?? ''}`,
      push: (remote: string | null) => `send your latest commits to ${remote ?? 'the remote copy'}`,
      pull: (remote: string | null) => `get the latest changes from ${remote ?? 'the remote copy'}`,
      commit: 'save your changes as a commit',
      makeFolder: (name: string) => `create the folder ${name}`,
      writeFile: (name: string) => `write ${name}`,
      touch: (name: string) => `create ${name}`,
      runTests: 'run the tests',
      runBuild: 'build the project',
      runScript: (name: string) => `run the ${name} script`,
      install: 'install packages',
      download: (host: string) => `download from ${host}`,
    },
    /**
     * Ticket 2039: what a command loses, every step of it that this app can name: "Loses unsaved changes and unpushed commits. Deletes build,
     * dist and new files." In Review each step says its own part.
     */
    loses: {
      changes: 'Loses unsaved changes',
      commits: 'Loses unsaved changes and unpushed commits',
      deletes: (what: readonly string[]): string => `Deletes ${what.length > 1 ? `${what.slice(0, -1).join(', ')} and ${what[what.length - 1]}` : what[0] ?? ''}`,
      folders: (names: readonly string[]): string => `Deletes the ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} folders` : `${names[0]} folder`}`,
      morePaths: (n: number): string => `${n} more ${n === 1 ? 'path' : 'paths'}`,
      branch: 'a branch',
      stash: 'saved work',
      newFiles: 'new files',
      /** With ignored files too (`git clean -x`): they are not new. */
      untracked: 'files git does not track',
    },
    /** The live line above the card while an approval waits (IDX-646 wording, same as the Needs-you rail). */
    waiting: 'Needs your OK to continue',
    /**
     * ticket 1259: the card's title is one plain line that says the thing, verb first ("Run tests", "Install packages"). The agent is named
     * in the small line above it ("Claude · High risk"). `andMore` adds the other steps of a chained command.
     */
    titles: {
      tests: 'Run tests', lint: 'Run the linter', format: 'Check the code', types: 'Check types', build: 'Build the project', dev: 'Start the app',
      script: (name: string) => `Run the ${name} script`, program: 'Run a script', /** ticket 2032: a script is named by its file: what it is for is not known. */ runFile: (file: string) => `Run the ${file} script`, command: 'Run a command', readDatabase: 'Read a database', database: 'Change a database', install: 'Install packages', uninstall: 'Remove packages', globalInstall: 'Install a tool on this Mac',
      read: 'Read files', search: 'Search files', list: 'List files', gitLook: 'Look at git changes', gitCommit: 'Commit changes', gitStage: 'Stage changes',
      gitSwitch: 'Switch branch', gitPush: 'Push commits', forcePush: 'Force-push commits', /** The branch it overwrites, when the line names it. */ forcePushTo: (branch: string) => `Force-push ${branch}`, gitPull: 'Pull changes', gitRewrite: 'Rewrite git history',
      discard: 'Throw away changes', gitClean: 'Delete untracked files', /** Ticket 2039: the same after another delete: "delete build folders and untracked files". */ gitCleanToo: 'untracked files', deleteBranch: 'Delete a branch', createFolder: 'Create a folder', copy: 'Copy files', move: 'Move files',
      write: 'Change files', deleteFile: 'Delete a file', deleteFiles: 'Delete files', deleteBuild: 'Delete build folders', deleteFolders: 'Delete folders',
      deleteProject: 'Delete the whole project folder', fetch: 'Fetch from the web', send: 'Send data to a server', publish: 'Publish a package', deploy: 'Deploy',
      deployTo: (where: string): string => `Deploy to ${where}`,
      pair: (first: string, second: string): string => `${first} and ${second.charAt(0).toLowerCase()}${second.slice(1)}`,
      release: 'Run the release script', readSecret: 'Read a secret file', printSecret: 'Print a password or token', sudo: 'Run as administrator',
      pipeToShell: 'Download and run a script', containers: 'Check containers', container: 'Run a container', cloud: (provider: string) => `Change ${provider} resources`,
      cloudRead: (provider: string) => `Read from ${provider}`, cloudDelete: (provider: string) => `Delete ${provider} resources`, stop: 'Stop a process',
      deleteOutside: 'Delete folders outside this project', gitApply: 'Apply a commit', setup: 'Check the setup',
      account: (cli: string) => `Change your ${cli} account`, accountRead: (cli: string) => `Look at your ${cli} account`,
      question: (n: number) => (n > 1 ? `Answer ${n} questions` : 'Answer a question'), plan: 'Review the plan',
      /** Tickets 2018 and 2020: what runs and where ("Run a script in marketing-site"). Only where it is true (`titleInPlace`). */
      inPlace: (title: string, place: string): string => `${title} in ${place}`,
      andMore: (title: string, n: number) => `${title} and ${n} more ${n === 1 ? 'step' : 'steps'}`,
    },
    /** The small line above the title: who asks, and the risk in words. */
    kicker: (agent: string, risk: string) => `${agent} · ${risk}`,
    /** Headline: one step, all read-only, mixed. */
    one: (agent: string, what: string) => `${agent} wants to run ${what}`,
    /** A delete is a finished sentence. "a command that deletes" stops before saying what. */
    deleteFiles: (agent: string) => `${agent} wants to delete files`,
    allRead: (agent: string, n: number, cloud: string | null) => `${agent} wants to run ${n} read-only ${n === 1 ? 'check' : 'checks'}${cloud ? ` on ${cloud}` : ''}`,
    someCloud: (n: number, provider: string) => ` (${n} on ${provider})`,
    mixed: (agent: string, n: number, parts: string) => `${agent} wants to run ${n} steps: ${parts}`,
    /** ticket 753: a step Bypass held, counted apart from its tag ("1 held · 2 run code"). */
    held: (n: number) => `${n} held`,
    oneCloud: (what: string, provider: string) => `${what} on ${provider}`,
    /** For a tool that is not a shell command: "<agent> wants to use <tool>". */
    tool: (agent: string, tool: string) => `${agent} wants to use ${tool}`,
    showAll: (n: number) => `Show all ${n}`,
    /** IDX-1404: the quiet notice for a high-risk request that arrives while you type: the chat and the action in words, never the raw command. */
    arrival: (chat: string, title: string) => `${chat} wants to ${title.charAt(0).toLowerCase()}${title.slice(1)}`,
    /** IDX-1404: a long command on the card folds to its first lines; this opens and closes the rest. */
    showCommand: 'Show the whole command',
    /** IDX-1404: the list of held lines pinned above a long command (its accessible name). */
    heldPinned: 'Held lines',
    showAllLines: 'Show all',
    showLess: 'Show less',
    copy: 'Copy',
    copied: 'Copied',
    copyTitle: WORDS.request.copy,
    stepsLabel: 'What it will run',
    /** "Always allow" scope, per CLI behaviour (see `alwaysScope` in command-steps.ts). */
    alwaysPatterns: (shown: string, more: number) => `Always allow ${shown}${more > 0 ? ` +${more} more` : ''}`,
    /** A scope that lasts only for this chat says so on the button (the hover text repeats it). A scope saved to the project keeps "Always allow". */
    chatPatterns: (shown: string, more: number) => `For this chat: allow ${shown}${more > 0 ? ` +${more} more` : ''}`,
    alwaysExact: 'For this chat: allow this exact command',
    alwaysTool: (tool: string) => `For this chat: allow ${tool}`,
    alwaysExactRequest: 'For this chat: allow this exact request',
    /** What a Claude mode switch lets through, said on the button. A mode that grants nothing is not listed. */
    alwaysModes: {
      acceptEdits: 'file changes without asking, deletes too',
      auto: 'what Claude’s own check passes, without asking',
      bypassPermissions: 'everything without asking',
    },
    alwaysFolder: (path: string): string => `work in the folder ${path}`,
    alwaysPlain: 'Always allow',
    alwaysHintChat: 'For the rest of this chat',
    alwaysHintProject: 'Saved to this project’s Claude settings',
    alwaysHintUser: 'Saved to your Claude settings, for every project',
    alwaysHintMixed: 'Some is saved to Claude settings; the rest lasts for this chat',
    alwaysHintGrok: 'For the rest of this chat; Grok may also remember it for this project',
    /** Shown when the chat is in Bypass and the CLI asked anyway (Grok keeps its own safety prompts, IDX-660 finding). */
    bypassNote: (agent: string) => `This chat is in Run without asking, and ${agent} asked anyway.`,
    /**
     * IDX-1183: the quiet decision line of an answer nobody pressed for, naming the rule the person chose that gave it. Every answer IDX gives
     * on its own writes one (a press writes "… by you from your Mac / phone").
     */
    byRule: (verb: string, rule: string, what: string) => `${verb} by ${rule}: ${what}`,
    rule: {
      timeout: (sec: number) => `your Trust setting “If I don’t answer” (${sec} s)`,
      pastChats: 'the past chats tool (reading only)',
      actForMe: 'another chat (Act for me)',
    },
  },
} as const;

/**
 * IDX-1163: the one answer flow of the approval card (desktop chat and Inbox row, same words as the phone). Friction scales with
 * risk: Low = one press and a short Undo; Medium = press, see the whole command, press again; High = Review, then hold.
 * Allow and Deny sit in two fixed slots, right-aligned: Deny, then Allow or Review (or Hold to allow) rightmost.
 */
export const APPROVAL_FLOW = {
  /** Low risk: how long Allow waits before it is sent. Undo inside this time sends nothing. */
  undoMs: PHONE_V2.undoMs,
  /** IDX-2035: Review pressed on an Inbox row opens the card on its Review step, if the card is there within this time. */
  openOnReviewMs: 3_000,
  /** After an answer is sent, how long the request may stay in the list before the card says it did not go through. */
  confirmMs: 3000,
  /** How long the quiet "Allowed" / "Denied" line stays if the request lingers. */
  sentLineMs: 10_000,
  copy: {
    stateWord: PHONE_NATIVE.approval.needsYou,
    allow: PHONE_V2.copy.approve,
    deny: PHONE_V2.copy.deny,
    risk: PHONE_V2.copy.risk,
    confirmTitle: PHONE_V2.copy.confirmTitle,
    notNow: PHONE_V2.copy.confirmCancel,
    /** A quiet way out of a decision sheet that sends nothing, for a person who cannot reach the scrim (VoiceOver, keyboard). */
    decideLater: 'Decide later',
    undo: WORDS.request.takeBack,
    sendNow: PHONE_V2.copy.runNow,
    allowing: (s: number): string => `Allowing in ${s} s`,
    /** Undo was pressed after the answer had already gone: nothing can be taken back, so it says so. */
    tooLate: 'Too late to undo. It was already sent, so the command may have started.',
    allowed: 'Allowed',
    denied: 'Denied',
    alwaysAllowed: 'Allowed, and remembered',
    sending: 'Sending…',
    failed: PHONE_V2.copy.approveFailed,
    denyNote: 'Say what to do instead',
    /** A question has no Deny: you answer it, or skip it and say what to do instead. The note box names the chat's own CLI. */
    skipNote: WORDS.question.dontAnswer,
    skip: WORDS.question.dontAnswer,
    skipWhy: (agent: string): string => `Tell ${agent} what to do instead`,
    highNote: 'High risk always asks. It never offers "always allow".',
    next: PHONE_NATIVE.next.title,
    nextLine: (title: string): string => `Next: ${title}`,
    /** ticket 1889: after the last waiting request elsewhere is answered: the way back to the chat the person left to answer it. */
    backTo: (title: string): string => `Back to ${title}`,
    more: (n: number): string => `+${n} more`,
    open: PHONE_NATIVE.next.open,
    /** Row form: the line before the command when the request is an edit. */
    edit: 'Edit',
    showAll: APPROVAL_CARD.copy.showAllLines,
  },
} as const;

/**
 * IDX-1546: the one record row every question, plan, form and approval leaves in the thread, whatever happened to it (answered, skipped,
 * closed, allowed, denied, answered for the person while away). The words of every case are here; a surface never spells them.
 */
export const DECISION_RECORD = {
  /** The most options and questions kept in a record, and the longest text of each. */
  maxQuestions: 10,
  maxOptions: 20,
  maxAskedChars: 4000,
  maxTextChars: 2000,
  copy: {
    /** The row's title, by what happened. */
    answered: (labels: string) => `You answered: ${labels}`,
    answeredForm: 'You answered a form',
    declinedForm: 'You declined a form',
    skippedQuestion: 'You skipped this question',
    approvedPlan: 'You approved the plan',
    keptPlanning: 'You kept planning',
    /** An approval keeps its older wording (verb + who + what), built by the host. */
    /** The fold's section names. */
    sectionQuestion: 'Question',
    sectionOptions: 'Options',
    sectionPlan: 'Plan',
    sectionAsked: 'Asked to run',
    sectionNote: 'Your note',
    sectionForm: 'Form',
    chosen: 'You chose this',
    otherAnswer: 'You wrote',
    noOptions: 'No options were offered.',
    /** Who decided and when ("You, on this Mac · 14:52"). `at` is already in the app's time format. */
    whoLine: {
      mac: (at: string) => `You, on this Mac · ${at}`,
      phone: (name: string | undefined, at: string) => `You, on ${name ?? 'your phone'} · ${at}`,
      away: (app: string, at: string) => `${app}, while you were away · ${at}`,
      rule: (rule: string, at: string) => `${rule} · ${at}`,
      agent: (at: string) => `Another chat, for you · ${at}`,
      none: (at: string) => `Closed with no answer · ${at}`,
    },
  },
} as const;

/**
 * ticket 1582: the question card asks one question at a time (a step per question, then a review step). Words and the one limit live here;
 * the card (`apps/renderer/src/chat/QuestionCard.tsx`) spells none of them. A request with one question has no steps and no review.
 */
export const QUESTION_STEPS = {
  copy: {
    stepOf: (n: number, total: number): string => `Question ${n} of ${total}`,
    reviewTitle: 'Check your answers',
    review: 'Review',
    back: 'Back',
    next: 'Next',
    edit: 'Edit',
    recommended: 'Recommended',
    chooseAny: 'Choose any',
    otherRow: 'Other…',
    otherPlaceholder: 'Type your answer',
    choose: 'choose',
    enterHint: 'next',
    enterSubmit: 'send',
    skippedAnswer: 'No answer',
    editLabel: (n: number): string => `Edit question ${n}`,
    /** The keys, said in the hover text of Next / Send (ticket 1899). */
    hintKeys: '↑↓ choose · ↵ answer',
    hintKeysMulti: '↑↓ move · Space tick · ↵ answer',
    hintType: 'or type below',
    dockLabel: 'Question',
  },
  /** A label that ends with this marks the option the agent recommends (the tag shows instead; the label sent back is unchanged). */
  recommendedSuffix: /\s*\((recommended)\)\s*$/i,
} as const;
