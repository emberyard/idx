/** IDX-1113: pictures from a phone: wire types. Spread into `methods` from one line. Limits and words: `PHONE_REMOTE.attachments`. */
import { z } from 'zod';
import { PHONE_REMOTE } from '../config.js';

const A = PHONE_REMOTE.attachments;
const Id = z.string().min(1);

/**
 * One piece of a picture. `uploadId` is made by the phone; pieces `0 … parts-1` arrive in order over the same socket. `deviceId` is
 * filled in by the Mac from the paired phone (a phone never names another). The reply to the last piece carries `id`; earlier pieces answer `id: null`.
 */
export const PhoneAttachmentPutParams = z.object({
  deviceId: Id,
  /** The chat the picture is for. */
  sessionId: Id,
  uploadId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  part: z.number().int().min(0),
  parts: z.number().int().min(1).max(Math.ceil(A.maxBytes / A.chunkBytes)),
  /** base64 of at most `chunkBytes` bytes. */
  data: z.string().max(Math.ceil((A.chunkBytes * 4) / 3) + 4),
});
export type PhoneAttachmentPutParams = z.infer<typeof PhoneAttachmentPutParams>;
/** What a phone sends (the Mac adds `deviceId`). */
export type PhoneAttachmentPutInput = Omit<PhoneAttachmentPutParams, 'deviceId'>;
export const PhoneAttachmentPutResult = z.object({
  /** Opaque. Null until the last piece. Pass it in `input.attachments` of `session.send`. */
  id: z.string().nullable(),
  /** What the Mac found the picture to be (from its bytes). Null until the last piece. */
  type: z.enum(A.types).nullable(),
  bytes: z.number().int().nonnegative().nullable(),
});
export type PhoneAttachmentPutResult = z.infer<typeof PhoneAttachmentPutResult>;

/** What a phone sends with `session.send`: its text and picture ids (never paths; a raw `images` list is refused). */
export interface PhoneSendInput {
  text: string;
  /** Ids from `phone.attachment.put`: this phone's own, unused, not older than `PHONE_REMOTE.attachments.idTtlMs`, at most `maxPerMessage`. */
  attachments?: string[];
  delivery?: 'queue' | 'now' | 'redirect';
}

/** A picture in a chat, by message and position among that message's pictures (never by path). */
export const SessionImageParams = z.object({ id: Id, messageId: Id, index: z.number().int().min(0).max(99) });
export type SessionImageParams = z.infer<typeof SessionImageParams>;
export const SessionImageResult = z.object({
  mime: z.literal('image/jpeg'),
  /** base64 of a JPEG whose longest side is at most `previewLongEdgePx`. */
  data: z.string(),
});
export type SessionImageResult = z.infer<typeof SessionImageResult>;

export const phoneAttachMethods = {
  /** Phone: one piece of a picture for a chat; the last piece's reply is its id. The Mac checks type, size and counts itself. */
  'phone.attachment.put': { params: PhoneAttachmentPutParams, result: PhoneAttachmentPutResult },
  /** Phone: a small preview of one picture in a chat's messages. Read-only. */
  'session.image': { params: SessionImageParams, result: SessionImageResult },
} as const;
