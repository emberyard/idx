import { ENV_DATA_DIR, ENV_FAKE_DRIVER } from '@idx/protocol/config';
import type { DriverRegistry } from '@idx/protocol/driver';
import { FakeDriver } from './sessions/fake-driver.js';
import { installLastResortHandlers } from './last-resort.js';
import { startHost } from './start-host.js';

// The Claude adapter registers here once it lands (constructed with claudeDriverConfig()).
const drivers: DriverRegistry = process.env[ENV_FAKE_DRIVER] === '1'
  ? { claude: (sessionId) => new FakeDriver(sessionId, { autoReply: true }) }
  : {};
const dataDir = process.env[ENV_DATA_DIR];
installLastResortHandlers(process, (message, extra) => { console.error(`[idx-host] ${message}`, extra ?? ''); });

const host = await startHost({ drivers, ...(dataDir ? { dataDir } : {}) });
// The only stdout line. The desktop supervisor matches on pid; the token is read from the 0600 lockfile, never printed.
process.stdout.write(`${JSON.stringify({ type: 'ready', port: host.port, pid: process.pid })}\n`);

const shutdown = (): void => {
  void host.close().finally(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
