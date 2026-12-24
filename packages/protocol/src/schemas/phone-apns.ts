/** Ticket 1899: iPhone alerts through Apple. Wire types, spread into `methods` from one line. */
import { z } from 'zod';
import { PHONE_APNS } from '../config-phone-alerts.js';

const DeviceId = z.string().min(1);

/** What the iPhone app registers: Apple's device token, which app it is and which of Apple's two services knows the token. */
export const PhoneApnsSubscription = z.object({
  token: z.string().regex(/^[0-9a-f]{64,200}$/),
  topic: z.enum(PHONE_APNS.topics),
  env: z.enum(['sandbox', 'production']),
});
export type PhoneApnsSubscription = z.infer<typeof PhoneApnsSubscription>;
/** `ready` = this Mac has a key and can send. */
export const PhoneApnsAlerts = z.object({ deviceId: DeviceId, ready: z.boolean(), subscribed: z.boolean() });
export type PhoneApnsAlerts = z.infer<typeof PhoneApnsAlerts>;

/** Mac Settings, Phone, iPhone alerts. Never carries the key back (only its masked hint). */
export const PhoneApnsConfig = z.object({
  ready: z.boolean(),
  keyHint: z.string().nullable(),
  keyId: z.string().nullable(),
  teamId: z.string().nullable(),
  /** The secret store cannot be opened, so a saved key cannot be read. */
  locked: z.boolean(),
});
export type PhoneApnsConfig = z.infer<typeof PhoneApnsConfig>;
export const PhoneApnsSaveParams = z.object({
  /** The text of the .p8 file; absent keeps the saved one. */
  key: z.string().max(PHONE_APNS.maxKeyChars).optional(),
  keyId: z.string().max(PHONE_APNS.idChars * 2),
  teamId: z.string().max(PHONE_APNS.idChars * 2),
});

export const phoneApnsMethods = {
  /** Phone, device scoped: can the Mac send Apple alerts, and is this phone registered. */
  'phone.alerts.apns.get': { params: z.object({ deviceId: DeviceId }), result: PhoneApnsAlerts },
  'phone.alerts.apns.subscribe': { params: z.object({ deviceId: DeviceId, subscription: PhoneApnsSubscription }), result: PhoneApnsAlerts },
  'phone.alerts.apns.unsubscribe': { params: z.object({ deviceId: DeviceId }), result: PhoneApnsAlerts },
  /** Mac only (never on PHONE_REMOTE.methods): the Apple push key. */
  'phone.apns.config': { params: z.object({}), result: PhoneApnsConfig },
  'phone.apns.save': { params: PhoneApnsSaveParams, result: PhoneApnsConfig },
  'phone.apns.clear': { params: z.object({}), result: PhoneApnsConfig },
} as const;
