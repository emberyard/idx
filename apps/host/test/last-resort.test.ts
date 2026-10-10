import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { installLastResortHandlers } from '../src/last-resort.js';

describe('installLastResortHandlers', () => {
  it('logs unhandled rejections and uncaught exceptions instead of letting the host die', () => {
    const proc = new EventEmitter();
    const logs: Array<[string, unknown]> = [];
    installLastResortHandlers(proc as unknown as Pick<NodeJS.Process, 'on'>, (m, e) => { logs.push([m, e]); });
    const boom = new RangeError("path should be a `path.relative()`d string, but got \"..\"");
    proc.emit('unhandledRejection', boom, Promise.resolve());
    proc.emit('uncaughtException', boom);
    expect(logs).toEqual([['unhandled rejection (host keeps running)', boom], ['uncaught exception (host keeps running)', boom]]);
    expect(proc.listenerCount('unhandledRejection')).toBe(1);
  });
});
