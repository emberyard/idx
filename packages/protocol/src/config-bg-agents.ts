/**
 * IDX-236: Background agents. The Claude Code CLI keeps "agent view" sessions (`claude --bg "<task>"` starts one; they run on after the
 * terminal closes) and lists them itself. IDX shows that list, one view per project, can peek at recent output (`claude logs`) and can stop one.
 * Nothing here starts an agent. Reply is not implemented: Claude Code 2.1.295 has no command that sends one message into a running
 * background session (docs/adapters/claude-background.md, captured 2026-11-02).
 *
 * SHAPE UNVERIFIED: no capture of `claude agents --json` exists in this repo (the only source is the agent-view docs, listed in
 * docs/design/orchestration/plan.md). The parser (`bg-agents.ts`) therefore accepts several plausible field names and drops what it cannot
 * read instead of guessing; the CLI arguments below are the one place to correct once Rahul has a real capture
 * (`scripts/live/fake-claude-bgagents.mjs` is shaped from the docs and must be compared with it). Browser-safe: no node built-ins.
 */

export const BG_AGENTS = {
  /** The Labs row (`LABS.features`, config.ts) and its words use this stable id. */
  labId: 'agents.background',
  /** The CLI's own commands. Verified against nothing yet (see above). The id is always one validated argument, never a shell string. */
  cli: {
    listArgs: ['agents', '--json'] as readonly string[],
    stopArgs: (id: string): string[] => ['stop', id],
    attachArgs: (id: string): string[] => ['attach', id],
    /** `claude logs <id>` (2.1.295). There is no line-count flag; IDX keeps the last `peekLines`. */
    logsArgs: (id: string): string[] => ['logs', id],
    /** A listing or a stop that takes longer than this is reported as "could not read", never as an empty list. */
    timeoutMs: 15_000,
    /** Output larger than this is not parsed. */
    maxBytes: 2_000_000,
  },
  /** An id the CLI printed is passed back only if it looks like this (so a stray flag or path can never reach the stop command). */
  idPattern: /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/,
  /** At most this many agents are shown; the line says how many more. */
  maxAgents: 200,
  /** The last line is cut to this length. */
  lastLineChars: 240,
  /** How many trailing lines of `claude logs` a Peek shows. */
  peekLines: 40,
  peekLineChars: 500,
  nameChars: 80,
  /** The list is read when the view opens and then this often while it stays open. */
  refreshMs: 10_000,
  /** The words the CLI may use for a status, mapped to the four IDX shows. Anything else reads "Not reported", never guessed. */
  statusWords: {
    running: ['running', 'working', 'active', 'in_progress', 'in-progress', 'busy', 'started', 'starting'],
    waiting: ['waiting', 'needs_input', 'needs-input', 'needs_you', 'blocked', 'input_required', 'idle', 'paused'],
    done: ['done', 'completed', 'complete', 'finished', 'succeeded', 'success'],
    failed: ['failed', 'error', 'errored', 'crashed'],
    stopped: ['stopped', 'cancelled', 'canceled', 'killed', 'terminated', 'exited'],
  },
  copy: {
    menu: 'Background agents…',
    title: (project: string) => `Background agents in ${project}`,
    note: 'These are the sessions the Claude CLI itself lists as running in the background (claude --bg). This app only reads that list and can stop one; it never starts one.',
    columns: { name: 'Name', started: 'Started', status: 'Status', last: 'Last line' },
    status: { running: 'Running', waiting: 'Waiting', done: 'Done', failed: 'Failed', stopped: 'Stopped', unknown: 'Not reported' },
    startedUnknown: 'Not reported',
    lastNone: 'No output reported',
    unnamed: 'Unnamed agent',
    startedAgo: (age: string) => `${age} ago`,
    open: 'Open', openLabel: (name: string) => `Open ${name} in a terminal`,
    peek: 'Peek', peekLabel: (name: string) => `Peek at ${name}`,
    peekEmpty: 'No recent output.',
    peekFailed: 'The Claude CLI did not return this session\'s output.',
    peekNotListed: 'That agent is no longer in the list, so nothing was read.',
    peekClose: 'Close peek',
    replyNote: 'Sending a message without opening the session is not available. This Claude CLI can list, show recent output, attach and stop, and it has no reply command.',
    stop: 'Stop', stopLabel: (name: string) => `Stop ${name}`,
    stopQuestion: (name: string) => `Stop ${name}? Work so far is kept.`,
    refresh: 'Refresh', done_: 'Done',
    otherProjects: (n: number) => `${n} more in other folders`,
    elsewhere: 'In folders that are not projects',
    more: (n: number) => `${n} more not shown`,
    empty: 'No background agents. Start one in a terminal with claude --bg "<task>".',
    off: 'Turn on Settings ▸ Labs ▸ Background agents to list them.',
    unavailable: 'Claude Code was not found, so background agents cannot be listed.',
    unreadable: 'The Claude CLI did not answer in time or in a form this app can read. Nothing was stopped.',
    stopFailed: 'The Claude CLI did not confirm the stop. The list below is what it reports now.',
    stopNotListed: 'That agent is no longer in the list, so nothing was stopped.',
    stoppedToast: (name: string) => `Stopped ${name}`,
  },
} as const;

export type BgStatus = 'running' | 'waiting' | 'done' | 'failed' | 'stopped' | 'unknown';
