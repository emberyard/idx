import { describe, expect, it } from 'vitest';
import { HEALTH } from '../src/config.js';
import { createDedupingLogger, logKey, type RepeatNotice } from '../src/log-dedupe.js';
import type { LogFields } from '../src/log-file.js';
import type { LogLevel } from '../src/observability.js';

/** Ticket 521: the same message once, then a count. */
const setup = () => {
  const out: Array<{ level: LogLevel; message: string; fields?: LogFields }> = [];
  const notices: RepeatNotice[] = [];
  let t = 1_000_000;
  const log = createDedupingLogger((level, message, fields) => { out.push({ level, message, ...(fields ? { fields } : {}) }); }, { now: () => t, onRepeat: (n) => notices.push(n) });
  return { out, notices, log, tick: (ms: number) => { t += ms; } };
};

describe('logKey', () => {
  it('ignores numbers and ids, keeps the words', () => {
    expect(logKey('session 1234abcd-1234-4234-8234-1234567890ab: 3 message(s) added outside IDX')).toBe(logKey('session ffffffff-1234-4234-8234-1234567890ab: 17 message(s) added outside IDX'));
    expect(logKey('chat budget: up to 6 live')).not.toBe(logKey('something else'));
    expect(logKey('failed', 'EMFILE: too many open files, watch /a')).toBe(logKey('failed', 'EMFILE: too many open files, watch /a'));
  });
});

describe('createDedupingLogger', () => {
  it('writes the first line, counts repeats, then writes one count line when the window ends', () => {
    const { out, log, tick } = setup();
    for (let i = 0; i < 1400; i++) { log('info', `session x: ${i} message(s) added outside IDX`); tick(10); }
    expect(out).toHaveLength(1);
    tick(HEALTH.dedupe.windowMs);
    log.sweep();
    expect(out).toHaveLength(2);
    expect(out[1]!.fields?.repeats).toBe(1399);
    expect(out[1]!.message).toMatch(/\[×1399 in \d+s\]$/);
    log.sweep();
    expect(out).toHaveLength(2); // nothing more to write
  });

  it('a repeat after the window starts a fresh window and writes the count of the old one first', () => {
    const { out, log, tick } = setup();
    log('warn', 'watch failed', { err: new Error('EMFILE') });
    log('warn', 'watch failed', { err: new Error('EMFILE') });
    tick(HEALTH.dedupe.windowMs + 1);
    log('warn', 'watch failed', { err: new Error('EMFILE') });
    expect(out.map((o) => o.fields?.repeats ?? 0)).toEqual([0, 1, 0]);
  });

  it('a different error text or level is a different message', () => {
    const { out, log } = setup();
    log('warn', 'watch failed', { err: new Error('EMFILE') });
    log('warn', 'watch failed', { err: new Error('EACCES') });
    log('error', 'watch failed', { err: new Error('EMFILE') });
    expect(out).toHaveLength(3);
  });

  it('flush writes pending counts', () => {
    const { out, log } = setup();
    log('info', 'a'); log('info', 'a'); log('info', 'a');
    log.flush();
    expect(out.at(-1)!.fields?.repeats).toBe(2);
  });

  it('raises one notice for a repeating warning, not for info, and not again inside the cooldown', () => {
    const { notices, log, tick } = setup();
    for (let i = 0; i < HEALTH.notice.afterRepeats * 3; i++) { log('info', 'chat budget: x'); log('warn', 'EMFILE watch failed'); }
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ level: 'warn', message: 'EMFILE watch failed', count: HEALTH.notice.afterRepeats });
    tick(HEALTH.notice.cooldownMs + HEALTH.dedupe.windowMs);
    for (let i = 0; i < HEALTH.notice.afterRepeats; i++) log('warn', 'EMFILE watch failed');
    expect(notices).toHaveLength(2);
  });

  it('a throwing notice never breaks logging', () => {
    const out: string[] = [];
    let t = 0;
    const log = createDedupingLogger((_l, m) => { out.push(m); }, { now: () => t++, onRepeat: () => { throw new Error('x'); } });
    for (let i = 0; i < HEALTH.notice.afterRepeats + 5; i++) log('warn', 'boom');
    expect(out).toEqual(['boom']);
  });

  it('is bounded: more keys than the cap write the oldest count out', () => {
    const { out, log } = setup();
    log('info', 'first'); log('info', 'first');
    const word = (n: number): string => { let w = ''; do { w = String.fromCharCode(97 + (n % 26)) + w; n = Math.floor(n / 26); } while (n > 0); return w; };
    for (let i = 0; i < HEALTH.dedupe.maxKeys; i++) log('info', `key ${word(i)}`);
    expect(out.some((o) => o.fields?.repeats === 1 && o.message.startsWith('first'))).toBe(true);
  });
});
