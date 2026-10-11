import { ClaudeDriver } from '@idx/adapter-claude';
import { ENV_FAKE_DRIVER } from '@idx/protocol/config';
import type { DriverRegistry } from '@idx/protocol/driver';
import { claudeDriverConfig } from './claude-config.js';
import { FAKE_DEV_COMMANDS, FakeDriver } from './sessions/fake-driver.js';

/**
 * The drivers the daemon binary starts with. Gemini is added by subsystem E inside startHost.
 * `IDX_FAKE_DRIVER=1` swaps Claude for the in-memory fake (tests, UI work without a logged-in CLI).
 */
export function defaultDrivers(env: Readonly<Record<string, string | undefined>> = process.env): DriverRegistry {
  if (env[ENV_FAKE_DRIVER] === '1') {
    return { claude: (sessionId) => Object.assign(new FakeDriver(sessionId, { autoReply: true }), { commands: FAKE_DEV_COMMANDS }) };
  }
  const cfg = claudeDriverConfig({ env });
  return { claude: (sessionId) => new ClaudeDriver({ sessionId, ...cfg, baseEnv: { ...env } }) };
}
