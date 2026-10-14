import { chmodSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { PHONE_ACCESS } from '@idx/protocol/config';
import { describe, expect, it } from 'vitest';
import { buildQueryOptions } from '../src/options.js';

const canUseTool = async (_t: string, input: Record<string, unknown>) => ({ behavior: 'allow' as const, updatedInput: input });

describe('phone access is off unless IDX turns it on (no real claude, temp HOME)', () => {
  it('the spawned command line overrides a user HOME that has remoteControlAtStartup: true', async () => {
    const home = mkdtempSync(join(tmpdir(), 'idx-phone-home-'));
    mkdirSync(join(home, '.claude'));
    writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ remoteControlAtStartup: true }));
    const fake = join(home, 'fake-claude');
    const log = join(home, 'argv.json');
    // A stand-in executable: records its argv and exits. The real CLI is never started.
    writeFileSync(fake, `#!/bin/sh\nprintf '%s\\n' "$@" > '${log}'\n`);
    chmodSync(fake, 0o755);
    const options = buildQueryOptions({ cwd: home, claudeExecutable: fake, baseEnv: { PATH: '/usr/bin:/bin', HOME: home }, profileEnv: {}, mode: 'ask', canUseTool });
    const q = query({ prompt: 'hi', options });
    try { for await (const _ of q) { /* ends when the stand-in exits */ } } catch { /* the stand-in speaks no protocol */ }
    expect(existsSync(log)).toBe(true);
    const argv = readFileSync(log, 'utf8').split('\n');
    const i = argv.indexOf('--settings');
    expect(i).toBeGreaterThanOrEqual(0);
    expect(JSON.parse(argv[i + 1] ?? '')).toMatchObject({ remoteControlAtStartup: false });
    expect(argv).not.toContain('--remote-control');
  });
  it('options carry the override as the flag settings layer', () => {
    const o = buildQueryOptions({ cwd: '/x', claudeExecutable: '/x/claude', baseEnv: {}, profileEnv: {}, mode: 'ask', canUseTool });
    expect(o.settings).toEqual(PHONE_ACCESS.startupOverride);
  });
});
