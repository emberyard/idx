import { describe, expect, it } from 'vitest';
import { DriverStateError } from '../src/driver.js';
import { FakeTransport, until } from './fake-transport.js';
import { helloTurn, idleOnly } from './fixtures/scenarios.js';
import { idN, makeDriver, startOpts } from './driver-harness.js';

describe('ClaudeDriver checkpoints + rewind', () => {
  it('maps a replayed prompt to the sent message (FIFO when uuids differ)', async () => {
    const { driver, seen } = makeDriver(new FakeTransport(helloTurn()));
    await driver.start(startOpts);
    const { messageId } = await driver.send({ text: 'hi' });
    await until(() => seen.checkpoints.length === 1, 'checkpoint');
    expect(seen.checkpoints[0]?.messageId).toBe(messageId);
    expect(seen.checkpoints[0]?.checkpointId).not.toBe(messageId);
    await driver.stop();
  });
  it('matches exactly when the CLI echoes our uuid', async () => {
    const { driver, seen } = makeDriver(new FakeTransport(helloTurn(idN(2))));
    await driver.start(startOpts);
    await driver.send({ text: 'hi' });
    await until(() => seen.checkpoints.length === 1, 'checkpoint');
    expect(seen.checkpoints[0]).toEqual({ messageId: idN(2), checkpointId: idN(2) });
    await driver.stop();
  });
  it('rewindFiles forwards to the live query and normalises the result', async () => {
    const t = new FakeTransport({ ...idleOnly(), rewind: { canRewind: true, filesChanged: ['/tmp/proj/a.ts'], insertions: 2, deletions: 1 } });
    const { driver } = makeDriver(t);
    await driver.start(startOpts);
    expect(await driver.rewindFiles('cp-1', { dryRun: true })).toEqual({ canRewind: true, error: undefined, filesChanged: ['/tmp/proj/a.ts'], insertions: 2, deletions: 1 });
    await driver.rewindFiles('cp-1');
    expect(t.last.calls).toEqual([{ method: 'rewindFiles', args: ['cp-1', { dryRun: true }] }, { method: 'rewindFiles', args: ['cp-1', undefined] }]);
    await driver.stop();
  });
  it('rewindFiles requires a live session', async () => {
    const { driver } = makeDriver(new FakeTransport(idleOnly()));
    await expect(driver.rewindFiles('cp-1')).rejects.toThrow(DriverStateError);
  });
});
