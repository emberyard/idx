import { isIP } from 'node:net';
import { join } from 'node:path';
import { ENV_DATA_DIR, HEADLESS, HOST_BIND_ADDRESS, MAX_TCP_PORT, idxPaths, type HeadlessSecretMode } from '@idx/protocol/config';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';
import { hostTokenOk } from '@idx/protocol/remote-host';

/** What `idx-host start` / `--headless` asked for. */
export interface HeadlessOptions {
  readonly dataDir: string;
  readonly bind: string;
  readonly port: number;
  readonly secrets: HeadlessSecretMode;
  /** Set only when the person passed `--token`. Otherwise the host generates one and keeps it in host.json. */
  readonly token?: string;
  readonly detach: boolean;
}

export type HostArgs =
  | { kind: 'desktop' }
  | { kind: 'headless'; options: HeadlessOptions }
  | { kind: 'health'; address: string; port: number }
  | { kind: 'help' }
  | { kind: 'error'; message: string };

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Where a headless host keeps its data when `--data` is absent: `IDX_DATA_DIR`, else on Linux the XDG data folder
 * (`$XDG_DATA_HOME/idx`, `~/.local/share/idx`), else the Mac app's folder.
 */
export function defaultHeadlessDataDir(env: Env, home: string, platform: string): string {
  const fromEnv = env[ENV_DATA_DIR];
  if (fromEnv) return fromEnv;
  if (platform === 'darwin') return idxPaths(home).root;
  const xdg = env.XDG_DATA_HOME && env.XDG_DATA_HOME.startsWith('/') ? env.XDG_DATA_HOME : join(home, '.local', 'share');
  return join(xdg, HEADLESS.xdgDataDir);
}

/** Loopback (127.0.0.0/8, ::1) or Tailscale (100.64.0.0/10, fd7a:115c:a1e0::/48). Everything else is refused (fail closed). */
export function bindAllowed(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const [a, b] = address.split('.').map(Number) as [number, number];
    if (a === HEADLESS.loopbackV4FirstOctet) return true;
    const ts = HEADLESS.tailscaleV4;
    return a === ts.firstOctet && (b & ts.secondOctetMask) === ts.secondOctet;
  }
  if (family === 6) {
    const lower = address.toLowerCase();
    return lower === '::1' || lower.startsWith(HEADLESS.tailscaleV6Prefix);
  }
  return false;
}

interface FlagBag {
  dataDir?: string;
  bind: string;
  port: number;
  secrets: HeadlessSecretMode;
  token?: string;
  detach: boolean;
  address?: string;
  error?: string;
}

function readFlags(argv: readonly string[], health: boolean): FlagBag {
  const bag: FlagBag = { bind: HOST_BIND_ADDRESS, port: health ? REMOTE_HOST.defaultPort : HEADLESS.defaultPort, secrets: 'auto', detach: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === HEADLESS.flag) continue;
    if (arg === '--detach') {
      if (health) return { ...bag, error: 'Unknown argument: --detach' };
      bag.detach = true;
      continue;
    }
    const eq = arg.indexOf('=');
    const name = eq > 0 ? arg.slice(0, eq) : arg;
    const value = (): string | undefined => (eq > 0 ? arg.slice(eq + 1) : argv[++i]);
    switch (name) {
      case '--data': {
        if (health) return { ...bag, error: 'Unknown argument: --data' };
        const v = value();
        if (!v || !v.startsWith('/')) return { ...bag, error: '--data needs an absolute folder path' };
        bag.dataDir = v;
        break;
      }
      case '--bind':
      case '--address': {
        const v = value();
        if (!v) return { ...bag, error: `${name} needs an address` };
        const address = v === 'localhost' ? HOST_BIND_ADDRESS : v;
        if (!bindAllowed(address)) return { ...bag, error: HEADLESS.copy.badBind(v) };
        if (health) bag.address = address;
        else bag.bind = address;
        break;
      }
      case '--port': {
        const n = Number(value());
        if (!Number.isInteger(n) || n < 0 || n > MAX_TCP_PORT) return { ...bag, error: `--port needs a number from 0 to ${MAX_TCP_PORT}` };
        bag.port = n;
        break;
      }
      case '--secrets': {
        if (health) return { ...bag, error: 'Unknown argument: --secrets' };
        const v = value();
        if (!HEADLESS.secretModes.includes(v as HeadlessSecretMode)) return { ...bag, error: `--secrets is one of ${HEADLESS.secretModes.join(', ')}` };
        bag.secrets = v as HeadlessSecretMode;
        break;
      }
      case '--token': {
        if (health) return { ...bag, error: 'Unknown argument: --token' };
        const v = value();
        if (!v || !hostTokenOk(v)) return { ...bag, error: REMOTE_HOST.copy.badToken };
        bag.token = v;
        break;
      }
      default:
        return { ...bag, error: `Unknown argument: ${arg}` };
    }
  }
  return bag;
}

/**
 * Parses the host's argv. No `start`, `health`, or `--headless` = the desktop-spawned host (unchanged behaviour).
 * Never throws: a bad argument is `{ kind: 'error' }` with the reason, and main prints it with the usage line.
 */
export function parseHostArgs(argv: readonly string[], env: Env, home: string, platform: string = process.platform): HostArgs {
  if (argv.includes('--help') || argv.includes('-h')) return { kind: 'help' };
  const words = [...argv];
  let mode: 'desktop' | 'headless' | 'health' = 'desktop';
  if (words[0] === REMOTE_HOST.healthWord) { mode = 'health'; words.shift(); }
  else if (words[0] === REMOTE_HOST.startWord) { mode = 'headless'; words.shift(); }
  else if (words.includes(HEADLESS.flag)) mode = 'headless';
  if (mode === 'desktop') return { kind: 'desktop' };
  const flags = readFlags(words, mode === 'health');
  if (flags.error) return { kind: 'error', message: flags.error };
  if (mode === 'health') return { kind: 'health', address: flags.address ?? flags.bind, port: flags.port };
  const options: HeadlessOptions = {
    dataDir: flags.dataDir ?? defaultHeadlessDataDir(env, home, platform),
    bind: flags.bind,
    port: flags.port,
    secrets: flags.secrets,
    detach: flags.detach,
    ...(flags.token ? { token: flags.token } : {}),
  };
  return { kind: 'headless', options };
}
