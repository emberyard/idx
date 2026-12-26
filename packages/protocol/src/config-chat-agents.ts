/**
 * IDX-1399: agents and jobs a chat started outside its own CLI. Every program a chat's CLI starts inherits the chat's environment,
 * `IDX_CHAT_ID=<chat id>` included, even when it is detached (`nohup … &`) and re-parented to launchd. The host reads the person's own
 * process list with environments once per `pollMs` (`ps -E`), keeps the programs that carry a chat id of THIS data folder and are not
 * that chat's own CLI or its tracked children, and shows them under the chat (Details ▸ Agents in this chat, the background strip, the
 * sidebar). Nothing is started; Stop is one SIGTERM to one pid after the person confirms. Browser-safe: no node built-ins.
 *
 * macOS limit (measured 25 Nov 2026): `ps -E` shows no environment for system binaries (`/bin/sleep`, `/bin/zsh`), so a plain shell loop is
 * found only through a program it starts that is not one (node, python from Homebrew, the agent CLIs).
 */

export const CHAT_AGENTS = {
  /** The Labs row (`LABS.features`, config.ts); checked per chat's project at every scan and before Stop. */
  labId: 'chats.started-agents',
  /** The environment variable the app gives every agent program it starts (`ENV_CONTROL_CALLER`, config-control.ts). */
  envName: 'IDX_CHAT_ID',
  /** One scan this often. */
  pollMs: 15_000,
  /** A process list or cwd read that takes longer is given up (the list keeps its last answer). */
  psTimeoutMs: 5_000,
  /** Output of `ps -E` larger than this is not read (an environment per process). */
  psMaxBytes: 32_000_000,
  lsofTimeoutMs: 4_000,
  /** At most this many programs are kept per scan (the rest are counted in the log, never listed). IDX-1912: was 40, which a real Mac passed, so the newest were missing. */
  maxPrograms: 200,
  /** How far up the parent chain is walked (a loop guard). */
  maxDepth: 64,
  /** The worker's own status file in its working folder: IDX shows its last line. `DONE` as that line means finished. */
  statusFile: 'STATUS.log',
  doneWord: 'DONE',
  statusTailBytes: 4_096,
  /** IDX-1421: Open log reads at most this much of the newest part of a STATUS.log (shown in IDX's Logs view). */
  logTailBytes: 512 * 1024,
  statusLineChars: 200,
  /** A status file not written for this long reads "Quiet for N min". */
  quietAfterMs: 10 * 60_000,
  /** A program that ended stays on the list (Ended / Finished) this long, then drops off. */
  keepEndedMs: 30 * 60_000,
  /** A pid is the same program only when its start time agrees within this (never decided by pid alone). */
  startToleranceMs: 2_500,
  /** The start of the prompt shown as the name. */
  promptChars: 72,
  commandChars: 96,
  /** A chat id read from an environment must look like this (anything else is ignored). */
  idPattern: /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/,
  /** Program names (base name of the program, or of the script an interpreter runs) that are agent CLIs, and the CLI mark they get. */
  agentPrograms: {
    claude: 'claude', codex: 'codex', gemini: 'gemini', grok: 'grok', 'cursor-agent': 'cursor', kimi: 'kimi', opencode: 'opencode',
  } as Readonly<Record<string, string>>,
  /** Path pieces that name an agent CLI run by node (`node …/@anthropic-ai/claude-code/cli.js`). */
  agentPaths: { '/claude-code/': 'claude', '/gemini-cli/': 'gemini', '/@openai/codex/': 'codex', '/opencode-ai/': 'opencode' } as Readonly<Record<string, string>>,
  /** Interpreters whose first script argument names the program. */
  interpreters: ['node', 'bun', 'deno', 'python', 'python3', 'ruby', 'perl', 'tsx', 'npx'] as readonly string[],
  /** Flags that carry the prompt and the model. */
  promptFlags: ['-p', '--print', '--prompt', '-i', '--prompt-interactive'] as readonly string[],
  modelFlags: ['--model', '-m'] as readonly string[],
  copy: {
    /** States, in the person's words. */
    working: 'Working',
    quiet: (min: number): string => `Quiet for ${min} min`,
    finished: 'Finished',
    ended: 'Ended',
    /** The Details top line while the chat's own helpers run and the chat itself is idle. */
    count: (n: number): string => (n === 1 ? '1 helper working' : `${n} helpers working`),
    countText: 'Started by this chat. Each runs on its own.',
    /** Rows. */
    startedHere: 'Started by this chat',
    lastStatus: 'Last status',
    openLog: 'Open log',
    /** IDX-1421: Open log shows the STATUS.log inside IDX, under the row; this closes it. */
    hideLog: 'Hide log',
    stop: 'Stop',
    stopAsk: 'Stop…',
    confirmStop: (name: string, ran: string): string => `Stop ${name}? It has been running ${ran}. Only this process gets the stop signal.`,
    stopped: 'Stop signal sent',
    notStopped: 'Could not stop it: it is no longer the program this chat started.',
    hover: (program: string, folder: string | null): string => `${program}${folder ? ` · in ${folder}` : ''}\nStarted by this chat (it carries the chat's id).`,
    /** ticket 1505: an agent with no prompt in its command line is named by its CLI and folder, never by the bare folder (a worktree name is not a name). */
    /** A background job whose command gives no usable name. */
    jobFallback: 'Background task',
    inFolder: (cli: string, folder: string): string => `${cli} agent in ${folder}`,
  },
} as const;
