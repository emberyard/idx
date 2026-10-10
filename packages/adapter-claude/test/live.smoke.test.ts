import { mkdtemp, realpath } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClaudeDriver } from '../src/driver.js';
import { listClaudeSessions } from '../src/sessions.js';

describe.skipIf(process.env.IDX_LIVE !== '1')('live Claude (IDX_LIVE=1)', () => {
  it('runs a turn, captures the id, lists it, hands off and resumes', async () => {
    const cwd = await realpath(await mkdtemp(join(tmpdir(), 'idx-live-')));
    const driver = new ClaudeDriver({
      sessionId: 'live-1', claudeExecutable: process.env.IDX_CLAUDE_PATH ?? join(homedir(), '.local/bin/claude'),
      baseEnv: process.env, terminalOnlyCommands: [], pauseGraceMs: 5000,
    });
    await driver.start({ cwd, mode: 'ask', profileEnv: {} });
    expect((await driver.supportedModels()).length).toBeGreaterThan(0);
    const settled = new Promise<void>((resolve) => driver.events.on('status', (s) => { if (s.status !== 'working') resolve(); }));
    await driver.send({ text: 'Reply with the single word: pong' });
    await settled;
    expect(driver.status).toBe('done');
    const id = driver.providerSessionId ?? '';
    expect((await listClaudeSessions({ dir: cwd })).map((s) => s.providerSessionId)).toContain(id);
    expect((await driver.pause()).args).toEqual(['--resume', id]);
    await driver.resume({ cwd, mode: 'ask', profileEnv: {}, providerSessionId: id });
    await driver.stop();
  }, 120_000);
});
