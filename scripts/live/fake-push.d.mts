// Types for fake-push.mjs (IDX-624 S2), so TypeScript tests can import it.
import type { ECDH } from 'node:crypto';

export interface Receiver { ecdh: ECDH; authSecret: Buffer; p256dh: string; auth: string }
export interface PushSubscriptionJson { endpoint: string; expirationTime: null; keys: { p256dh: string; auth: string }; [key: string]: unknown }
export interface CheckedPush { ok: boolean; problem?: string; payload?: Record<string, unknown>; claims?: { aud: string; exp: number; sub: string }; headers?: Record<string, string> }
export interface FakePush {
  origin: string;
  pushes: Array<{ path: string; payload: Record<string, unknown>; claims: { aud: string; exp: number; sub: string }; headers: Record<string, string> }>;
  refused: string[];
  endpoint(name: string): string;
  answer(status: number): void;
  close(): Promise<void>;
}
export function makeReceiver(): Receiver;
export function subscriptionFor(receiver: Receiver, endpoint: string): PushSubscriptionJson;
export function checkPush(req: { url: string; headers: Record<string, string>; body: Uint8Array }, receiver: Receiver, nowMs?: number): CheckedPush;
export function startFakePush(receiver: Receiver): Promise<FakePush>;
