import { ENV_DATA_DIR, ENV_SECRETS_PROVIDER_STDIN, SECRETS } from '@idx/protocol/config';
import { defaultDrivers } from './drivers.js';
import { installLastResortHandlers } from './last-resort.js';
import { readFirstLine } from './secrets/stdin-token.js';
import { startHost } from './start-host.js';

// IDX-34: the desktop's one-time provider token arrives on stdin (never in env, where `ps eww` would show it).
const secretsProviderToken = process.env[ENV_SECRETS_PROVIDER_STDIN] === '1'
  ? await readFirstLine(process.stdin, SECRETS.providerStdinTimeoutMs)
  : undefined;
delete process.env[ENV_SECRETS_PROVIDER_STDIN];
const drivers = defaultDrivers();
const dataDir = process.env[ENV_DATA_DIR];
installLastResortHandlers(process, (message, extra) => { console.error(`[idx-host] ${message}`, extra ?? ''); });

const host = await startHost({ drivers, secretsProviderToken, ...(dataDir ? { dataDir } : {}) });
// The only stdout line. The desktop supervisor matches on pid; the token is read from the 0600 lockfile, never printed.
process.stdout.write(`${JSON.stringify({ type: 'ready', port: host.port, pid: process.pid })}\n`);

const shutdown = (): void => {
  void host.close().finally(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
