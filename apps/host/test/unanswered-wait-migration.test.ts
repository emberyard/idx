import { afterEach, describe, expect, it } from 'vitest';
import { SettingsService } from '../src/settings/settings-service.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env.cleanup());

describe('the old seconds timer becomes the one wait, once', () => {
  it('turns 90 s into 2 minutes and clears the seconds timer', () => {
    env = makeTestEnv();
    const s = new SettingsService(env.deps);
    s.set({ approvalTimeoutSec: 90 });
    expect(s.migrateUnansweredWait()).toBe(true);
    expect(s.get().approvalAwayMinutes).toBe(2);
    expect(s.get().approvalTimeoutSec).toBe(0);
  });
  it('never goes below one minute', () => {
    env = makeTestEnv();
    const s = new SettingsService(env.deps);
    s.set({ approvalTimeoutSec: 10 });
    s.migrateUnansweredWait();
    expect(s.get().approvalAwayMinutes).toBe(1);
  });
  it('keeps a wait the person already chose in minutes', () => {
    env = makeTestEnv();
    const s = new SettingsService(env.deps);
    s.set({ approvalTimeoutSec: 30, approvalAwayMinutes: 15 });
    s.migrateUnansweredWait();
    expect(s.get().approvalAwayMinutes).toBe(15);
    expect(s.get().approvalTimeoutSec).toBe(0);
  });
  it('runs once: a later seconds value is left alone', () => {
    env = makeTestEnv();
    const s = new SettingsService(env.deps);
    expect(s.migrateUnansweredWait()).toBe(false);
    s.set({ approvalTimeoutSec: 60 });
    expect(s.migrateUnansweredWait()).toBe(false);
    expect(s.get().approvalTimeoutSec).toBe(60);
  });
});
