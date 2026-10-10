import { homedir } from 'node:os';
import {
  CLAUDE_PAUSE_GRACE_MS, CLAUDE_TERMINAL_ONLY_COMMANDS, claudeClientApp, claudeExecutable,
} from '@idx/protocol/config';
import { HOST_VERSION } from './version.js';

/** What the host passes into the Claude driver's constructor (plan B: the adapter bakes in no defaults). */
export interface ClaudeDriverHostConfig {
  readonly claudeExecutable: string;
  readonly terminalOnlyCommands: readonly string[];
  readonly pauseGraceMs: number;
  readonly clientApp: string;
}

export function claudeDriverConfig(
  runtime: { home?: string | undefined; env?: Readonly<Record<string, string | undefined>> | undefined } = {},
): ClaudeDriverHostConfig {
  return {
    claudeExecutable: claudeExecutable(runtime.home ?? homedir(), runtime.env ?? process.env),
    terminalOnlyCommands: CLAUDE_TERMINAL_ONLY_COMMANDS,
    pauseGraceMs: CLAUDE_PAUSE_GRACE_MS,
    clientApp: claudeClientApp(HOST_VERSION),
  };
}
