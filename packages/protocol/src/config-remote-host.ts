/**
 * A host that runs on its own machine (Linux or another Mac). The desktop, phone and browser are screens.
 * Words and limits live here so they do not collide with the shared config module.
 * Browser-safe: no node built-ins.
 */

export const REMOTE_HOST = {
  /** `idx-host start` is the same host as `--headless`, plus a token and a detach flag. */
  startWord: 'start',
  healthWord: 'health',
  healthPath: '/health',
  previewPrefix: '/preview/',
  /** Sent by the desktop preview bridge. Never put this value in a page URL. */
  tokenHeader: 'x-idx-host-token',
  tokenMin: 16,
  tokenMax: 128,
  /** Same shape as a generated host token (64 hex chars) and a hand-typed one. */
  tokenPattern: /^[A-Za-z0-9._~-]{16,128}$/,
  /**
   * IDX-1342 (security review 22 Nov, finding 23): wrong-token upgrades past `freeFailures` in `windowMs` wait `delayMs` before their 401,
   * at most `maxHeld` at once (more are closed at once). A right token is never slowed.
   */
  authBackoff: { freeFailures: 20, windowMs: 60_000, delayMs: 1_000, maxHeld: 32 },
  /**
   * IDX-1334: where a headless host that made its own token keeps it: `~/<tokenDir>/<data folder, encoded>.token` (0600, folder 0700), outside
   * the data folder and never in host.json. The risk rater rates reading it serious. The ssh flow reads it there.
   */
  tokenDir: '.config/idx-host',
  /** How long `start --detach` waits for /health before giving up. */
  detachTimeoutMs: 20_000,
  healthPollMs: 200,
  healthTimeoutMs: 4_000,
  sshConnectTimeoutSec: 8,
  cloneTimeoutMs: 120_000,
  /** Default listen port, matching the headless host default (47110). */
  defaultPort: 47110,
  usage: [
    'Usage:',
    '  idx-host start [--data <dir>] [--bind <address>] [--port <n>] [--token <token>] [--secrets auto|secret-service|keyfile] [--detach]',
    '  idx-host health [--address <address>] [--port <n>]',
    '  idx-host --headless [--data <dir>] [--bind <address>] [--port <n>] [--secrets auto|secret-service|keyfile]',
  ].join('\n'),
  copy: {
    thisMac: 'This Mac',
    hosts: 'Hosts',
    palette: 'Where chats run\u2026',
    addAddress: 'Add by address',
    addSsh: 'Add over SSH',
    use: 'Use this host',
    remove: 'Remove',
    name: 'Name',
    address: 'Address',
    port: 'Port',
    token: 'Token',
    sshTarget: 'SSH host',
    sshTargetHelp: 'user@host, the machine you can already reach with ssh.',
    dataDir: 'Data folder on that machine',
    identity: 'Key file (optional)',
    remotePort: 'Port on that machine',
    signIn: 'Sign in to an agent in a terminal on this host. This app never copies or stores a subscription login.',
    tokenHelp: "The token is in ~/.config/idx-host on that machine. It only lets this app connect. It is not an agent login.",
    clone: 'Clone a git URL',
    cloneHelp: 'The folder is created on this host, not on this Mac.',
    cloneAction: 'Clone on this host',
    dropRefused: 'Drop a git URL instead. Folders from this Mac are not on that host.',
    healthDown: 'This host is not answering.',
    /** ticket 1926: a window set to another machine that cannot be reached at start. */
    unreachableTitle: (label: string): string => `${label} is not answering`,
    unreachable: 'This window runs its chats there. Try again, or use this Mac.',
    tryAgain: 'Try again',
    useThisMac: 'Use This Mac',
    sshFail: 'SSH did not connect. Use a key that signs in without a password prompt, then try again.',
    already: 'This host is already running.',
    catchingUp: 'Opening this host…',
    detachPort: '--detach needs a fixed --port (not 0).',
    detachSlow: 'The host did not answer its health check in time.',
    previewNone: 'No preview port yet. Start the app in a terminal on this host, then open its port.',
    openPort: 'Open port',
    openTerminal: 'Open a terminal',
    badToken: 'The token must be 16 to 128 letters, numbers, or . _ ~ -',
    badAddress: 'The address must be a host name or an IP address.',
    badTarget: 'The SSH host must look like user@host, with no spaces.',
    cloneFailed: 'Could not clone that git URL on this host.',
    previewRefused: 'That port cannot be opened from here.',
    previewDown: 'This preview is not answering.',
  },
} as const;
