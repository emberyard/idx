import type { Db } from '../db/database.js';
import { LINK_HOST } from '@idx/protocol';
import { APNS_EXPIRE_SEC, hostAcceptLockScreenDeny } from './apns.js';

/** Settings row. Absent, or any value other than `show`, hides the command on the lock screen. */
export const APNS_LOCK_SCREEN_COMMAND_KEY = 'apns:lockScreenCommand';

const sentAt = new Map<string, number>();

/** The host's own clock when this permission's APNs alert was built. The phone does not supply it. */
export function rememberApnsPush(permissionId: string, ts: number): void {
  const cutoff = ts - APNS_EXPIRE_SEC * LINK_HOST.msPerSec;
  for (const [id, at] of sentAt) if (at < cutoff) sentAt.delete(id);
  sentAt.set(permissionId, ts);
}

export function apnsPushAt(permissionId: string): number | null {
  return sentAt.get(permissionId) ?? null;
}

/** Default is hide. Only the stored string `show` puts the command on the lock screen. */
export function lockScreenShowsCommand(stored: unknown): boolean {
  return stored === 'show';
}

export function writeLockScreenCommand(db: Db, show: boolean): void {
  if (!show) {
    db.prepare('DELETE FROM settings WHERE key = ?').run(APNS_LOCK_SCREEN_COMMAND_KEY);
    return;
  }
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(APNS_LOCK_SCREEN_COMMAND_KEY, JSON.stringify('show'));
}

export type LockScreenRefusal = 'off' | 'expired' | 'closed';
export type LockScreenGateResult = { ok: true } | { ok: false; reason: LockScreenRefusal };

/**
 * Same order as `hostAcceptLockScreenDeny`: Use anywhere off, then a closed request, then a push older than its expiry.
 * No recorded push time fails closed as expired, without treating a missing clock as time zero.
 */
export function gateLockScreenDeny(input: { now: number; ts: number | null; open: boolean; useAnywhere: boolean }): LockScreenGateResult {
  const ts = input.ts === null ? input.now - APNS_EXPIRE_SEC * LINK_HOST.msPerSec - 1 : input.ts;
  return hostAcceptLockScreenDeny({ now: input.now, ts, open: input.open, useAnywhere: input.useAnywhere });
}

export type LockScreenDecision =
  | { kind: 'plain' }
  | { kind: 'forward'; params: Record<string, unknown> }
  | { kind: 'refuse'; reason: LockScreenRefusal | 'allow' };

/** A lock-screen answer is a Deny, or it is refused. An in-app answer has no `lockScreen` flag and is left alone. */
export function decideLockScreenAnswer(params: unknown, gate: () => LockScreenGateResult): LockScreenDecision {
  if (!params || typeof params !== 'object' || (params as { lockScreen?: unknown }).lockScreen !== true) return { kind: 'plain' };
  const raw = params as Record<string, unknown>;
  if (raw.decision !== 'deny') return { kind: 'refuse', reason: 'allow' };
  const result = gate();
  if (!result.ok) return { kind: 'refuse', reason: result.reason };
  const { lockScreen: _dropped, ...rest } = raw;
  return { kind: 'forward', params: rest };
}

/** Calls `answer` only after the gate passes. A stale, closed, or switched-off request is not answered. */
export async function answerLockScreenDeny(
  facts: { now: number; ts: number | null; open: boolean; useAnywhere: boolean },
  answer: () => Promise<void>,
): Promise<LockScreenGateResult> {
  const gate = gateLockScreenDeny(facts);
  if (!gate.ok) return gate;
  await answer();
  return { ok: true };
}
