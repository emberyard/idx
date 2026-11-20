import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { AWAY_ANSWER } from '@idx/protocol/config-away';
import { afterEach, describe, expect, it } from 'vitest';
import { SettingsService } from '../src/settings/settings-service.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

/**
 * IDX-1237 (review N9-91-01): an upgrade must never switch on answering for the person. An old safe-request timer
 * (`approvalTimeoutSec`) stays what it was; it is never turned into "answer questions and plans for me" (`approvalAwayMinutes`).
 */
let env: TestEnv;
afterEach(() => env.cleanup());

const SRC = join(__dirname, '..', 'src');
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
});

describe('an upgrade never widens what runs without the person', () => {
  it('a fresh install answers nothing for you: no away answering, no safe-request timer, cautious requests wait', () => {
    env = makeTestEnv();
    const s = new SettingsService(env.deps).get();
    expect(s.approvalAwayMinutes ?? AWAY_ANSWER.offMinutes).toBe(AWAY_ANSWER.offMinutes);
    expect(s.approvalTimeoutSec ?? 0).toBe(0);
    expect(s.approvalCautionWhenAway ?? false).toBe(false);
  });

  it('an old seconds timer reads back as itself and away answering stays off', () => {
    env = makeTestEnv();
    const svc = new SettingsService(env.deps);
    svc.set({ approvalTimeoutSec: 90 });
    const s = svc.get();
    expect(s.approvalTimeoutSec).toBe(90);
    expect(s.approvalAwayMinutes ?? AWAY_ANSWER.offMinutes).toBe(AWAY_ANSWER.offMinutes);
  });

  it('no host code writes approvalAwayMinutes or switches on cautious requests by itself (only the person, from Settings)', () => {
    const writers = files(SRC).filter((f) => {
      const text = readFileSync(f, 'utf8');
      return /\.set\(\{[^}]*approvalAwayMinutes/.test(text) || /\.set\(\{[^}]*approvalCautionWhenAway:\s*true/.test(text);
    });
    expect(writers).toEqual([]);
  });
});
