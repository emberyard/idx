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

  it('while the host is still starting, an escaped error ends it with exit 1 and a log line that does not claim it keeps running (IDX-549)', () => {
    const proc = new EventEmitter();
    const logs: string[] = [];
    const exits: number[] = [];
    let starting = true;
    installLastResortHandlers(proc as unknown as Pick<NodeJS.Process, 'on'>, (m) => { logs.push(m); }, undefined, { starting: () => starting, exit: (c) => { exits.push(c); } });
    proc.emit('uncaughtException', new Error('boom'));
    proc.emit('unhandledRejection', new Error('boom'), Promise.resolve());
    expect(exits).toEqual([1, 1]);
    expect(logs.every((l) => !l.includes('keeps running'))).toBe(true);
    starting = false;
    proc.emit('uncaughtException', new Error('late'));
    expect(exits).toEqual([1, 1]);
    expect(logs.at(-1)).toBe('uncaught exception (host keeps running)');
  });
});
