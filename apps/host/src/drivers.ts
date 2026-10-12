import { ClaudeDriver } from '@idx/adapter-claude';
import { ENV_FAKE_DRIVER, FAKE_DRIVER_PERMISSION_PROMPT } from '@idx/protocol/config';
import type { DriverRegistry } from '@idx/protocol/driver';
import { claudeDriverConfig } from './claude-config.js';
import { FAKE_DEV_COMMANDS, FakeDriver } from './sessions/fake-driver.js';

/**
 * The drivers the daemon binary starts with. Gemini is added by subsystem E inside startHost.
 * `IDX_FAKE_DRIVER=1` swaps Claude for the in-memory fake (tests, UI work without a logged-in CLI).
 */
export function defaultDrivers(
  env: Readonly<Record<string, string | undefined>> = process.env,
  /** IDX-46: the resolved `claude` (ClaudeCliService.currentPath), read when each driver is created. */
  opts: { claudeExecutable?: (() => string) | undefined } = {},
): DriverRegistry {
  if (env[ENV_FAKE_DRIVER] === '1') {
    return { claude: (sessionId) => Object.assign(new FakeDriver(sessionId, { autoReply: true, permissionPrefix: FAKE_DRIVER_PERMISSION_PROMPT }), { commands: FAKE_DEV_COMMANDS }) };
  }
  const cfg = claudeDriverConfig({ env });
  return {
    claude: (sessionId) => new ClaudeDriver({ sessionId, ...cfg, claudeExecutable: opts.claudeExecutable?.() ?? cfg.claudeExecutable, baseEnv: { ...env } }),
  };
}
