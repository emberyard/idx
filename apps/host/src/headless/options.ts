import { isIP } from 'node:net';
import { join } from 'node:path';
import { ENV_DATA_DIR, HEADLESS, HOST_BIND_ADDRESS, MAX_TCP_PORT, idxPaths, type HeadlessSecretMode } from '@idx/protocol/config';

/** IDX-701 B1: what `idx-host --headless …` asked for. */
export interface HeadlessOptions {
  readonly dataDir: string;
  readonly bind: string;
  readonly port: number;
  readonly secrets: HeadlessSecretMode;
}

export type HostArgs =
  | { kind: 'desktop' }
  | { kind: 'headless'; options: HeadlessOptions }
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

/**
 * Parses the host's argv. No `--headless` = the desktop-spawned host (unchanged behaviour). Never throws: a bad
 * argument is `{ kind: 'error' }` with the reason, and main prints it with the usage line.
 */
export function parseHostArgs(argv: readonly string[], env: Env, home: string, platform: string = process.platform): HostArgs {
  if (argv.includes('--help') || argv.includes('-h')) return { kind: 'help' };
  if (!argv.includes(HEADLESS.flag)) return { kind: 'desktop' };
  let dataDir: string | undefined;
  let bind: string = HOST_BIND_ADDRESS;
  let port: number = HEADLESS.defaultPort;
  let secrets: HeadlessSecretMode = 'auto';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === HEADLESS.flag) continue;
    const eq = arg.indexOf('=');
    const name = eq > 0 ? arg.slice(0, eq) : arg;
    const value = (): string | undefined => (eq > 0 ? arg.slice(eq + 1) : argv[++i]);
    switch (name) {
      case '--data': {
        const v = value();
        if (!v || !v.startsWith('/')) return { kind: 'error', message: '--data needs an absolute folder path' };
        dataDir = v;
        break;
      }
      case '--bind': {
        const v = value();
        if (!v) return { kind: 'error', message: '--bind needs an address' };
        const address = v === 'localhost' ? HOST_BIND_ADDRESS : v;
        if (!bindAllowed(address)) return { kind: 'error', message: HEADLESS.copy.badBind(v) };
        bind = address;
        break;
      }
      case '--port': {
        const n = Number(value());
        if (!Number.isInteger(n) || n < 0 || n > MAX_TCP_PORT) return { kind: 'error', message: `--port needs a number from 0 to ${MAX_TCP_PORT}` };
        port = n;
        break;
      }
      case '--secrets': {
        const v = value();
        if (!HEADLESS.secretModes.includes(v as HeadlessSecretMode)) return { kind: 'error', message: `--secrets is one of ${HEADLESS.secretModes.join(', ')}` };
        secrets = v as HeadlessSecretMode;
        break;
      }
      default:
        return { kind: 'error', message: `Unknown argument: ${arg}` };
    }
  }
  return { kind: 'headless', options: { dataDir: dataDir ?? defaultHeadlessDataDir(env, home, platform), bind, port, secrets } };
}
