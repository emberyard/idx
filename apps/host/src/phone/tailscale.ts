import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { PhoneTailscale } from '@idx/protocol/schemas';

/** Runs a read-only CLI command; resolves to stdout, or null on any failure or timeout. */
export type ReadOnlyRun = (file: string, args: readonly string[], timeoutMs: number) => Promise<string | null>;

/**
 * IDX-1689: the Mac app's own binary (`Tailscale.app/Contents/MacOS/Tailscale`) acts as the CLI only when it sees a terminal
 * setting (`TERM`) or `TAILSCALE_BE_CLI=1`. The host has neither, so the binary tried to start a second GUI ("Another instance is
 * already running"), every probe read as not running, the pairing QR fell back to home Wi-Fi and Serve requests got 403.
 */
export const tailscaleCliEnv = (base: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({ ...base, TAILSCALE_BE_CLI: '1' });

export const runReadOnly: ReadOnlyRun = (file, args, timeoutMs) => new Promise((resolve) => {
  execFile(file, [...args], { timeout: timeoutMs, maxBuffer: PHONE_REMOTE.tailscale.maxOutputBytes, env: tailscaleCliEnv(process.env) }, (err, stdout) => resolve(err ? null : stdout));
});

const parse = (text: string | null): Record<string, unknown> | null => {
  if (!text) return null;
  try {
    const v = JSON.parse(text) as unknown;
    return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/**
 * IDX-624: what Tailscale on this Mac looks like, read-only: installed, connected, this Mac's MagicDNS name, and whether
 * `tailscale serve` already forwards to the phone port. Only `status --json` and `serve status --json` are ever run; IDX
 * never installs, signs in or changes Tailscale (the user runs the one serve command themselves).
 */
export async function probeTailscale(port: number, deps: { exists?: (p: string) => boolean; run?: ReadOnlyRun } = {}): Promise<PhoneTailscale> {
  const exists = deps.exists ?? existsSync;
  const run = deps.run ?? runReadOnly;
  const t = PHONE_REMOTE.tailscale;
  const serveCommand = t.serveCommand(port);
  const cli = t.cliPaths.find((p) => exists(p));
  const installed = cli !== undefined || exists(t.appPath);
  if (!cli) return { installed, running: false, serveCommand };
  const status = parse(await run(cli, ['status', '--json'], t.statusTimeoutMs));
  const running = status?.BackendState === 'Running';
  const backendState = typeof status?.BackendState === 'string' && status.BackendState ? status.BackendState : undefined;
  // IDX-1684: Tailscale lists the names it can issue HTTPS certificates for; none (null or empty) means HTTPS is off on the tailnet.
  const httpsCerts = status && 'CertDomains' in status ? Array.isArray(status.CertDomains) && status.CertDomains.length > 0 : undefined;
  const self = status && typeof status.Self === 'object' && status.Self !== null ? (status.Self as Record<string, unknown>) : null;
  const dnsName = typeof self?.DNSName === 'string' && self.DNSName ? self.DNSName.replace(/\.$/, '') : undefined;
  const users = status && typeof status.User === 'object' && status.User !== null ? (status.User as Record<string, unknown>) : null;
  const userId = self?.UserID;
  const user = users && (typeof userId === 'number' || typeof userId === 'string') ? users[String(userId)] : null;
  const loginName = user && typeof user === 'object' ? (user as { LoginName?: unknown }).LoginName : undefined;
  const selfLogin = typeof loginName === 'string' && loginName ? loginName : undefined;
  const identity = { cliPath: cli, ...(backendState ? { backendState } : {}), ...(httpsCerts !== undefined ? { httpsCerts } : {}), ...(dnsName ? { dnsName } : {}), ...(selfLogin ? { selfLogin } : {}) };
  if (!running) return { installed, running, serveCommand, ...identity };
  const serve = await run(cli, ['serve', 'status', '--json'], t.statusTimeoutMs);
  const serving = serve === null ? undefined : serve.includes(`127.0.0.1:${port}`);
  return { installed, running, serveCommand, ...identity, ...(serving !== undefined ? { serving } : {}) };
}
