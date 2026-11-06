import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { PushChannel } from './push-channels.js';
import type { PushResponse } from './web-push.js';

/** Expo's push token. The raw FCM registration secret is not accepted. */
const TOKEN = /^ExponentPushToken\[[A-Za-z0-9_-]{10,180}\]$/;

export interface FcmTarget { token: string; platform: 'android' }

/**
 * Android alerts (IDX-997). The phone registers an Expo push token. This build stores it and does not
 * call FCM or exp.host. A later sender can read the same row. `send` is deferred so a test does not
 * look delivered and does not look like a broken subscription.
 */
export class FcmChannel implements PushChannel<FcmTarget> {
  readonly id = 'fcm' as const;

  accept(raw: unknown): FcmTarget {
    const o = raw as { token?: unknown; platform?: unknown } | null;
    if (!o || typeof o.token !== 'string' || !TOKEN.test(o.token) || o.platform !== 'android') {
      throw new RpcError(RpcErrorCode.Forbidden, 'That is not an Android push token from this app.');
    }
    return { token: o.token, platform: 'android' };
  }

  read(stored: unknown): FcmTarget | null {
    const s = stored as Partial<FcmTarget> | null;
    return s && typeof s.token === 'string' && TOKEN.test(s.token) && s.platform === 'android' ? { token: s.token, platform: 'android' } : null;
  }

  key(t: FcmTarget): string {
    return t.token;
  }

  label(): string {
    return 'android';
  }

  send(): Promise<PushResponse> {
    return Promise.resolve({ status: 0, body: 'deferred', deferred: true });
  }
}
