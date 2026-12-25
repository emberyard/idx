import { plainFailure } from '@idx/protocol/config-plain-failure';
import { PHONE_COMPAT, featureSince } from '@idx/protocol/config-compat';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { Message, PhoneAttachmentPutInput, PhoneAttachmentPutResult, PhoneSendInput, SessionImageParams, SessionImageResult } from '@idx/protocol/schemas';
import { newNoteId, toBase64 } from './voice.ts';

/**
 * IDX-1113: the phone side of sending pictures to a chat, shared by the iPhone app and the phone web app (no UI, no platform code).
 * `putPhoneImage` cuts one picture into pieces and sends them (`phone.attachment.put`); the reply to the last piece is the picture's id.
 * Send the ids with `session.send` as `input.attachments` (see `PhoneSendInput`). `imagePreviewParams` finds the pictures in a chat's
 * messages so the thread can ask for each one's preview (`session.image`).
 */

const A = PHONE_REMOTE.attachments;

export type AttachmentPutCall = (method: 'phone.attachment.put', params: PhoneAttachmentPutInput) => Promise<PhoneAttachmentPutResult>;
export type ImagePreviewCall = (method: 'session.image', params: SessionImageParams) => Promise<SessionImageResult>;
export type { PhoneAttachmentPutInput, PhoneAttachmentPutResult, PhoneSendInput, SessionImageParams, SessionImageResult };

export class AttachmentLocalError extends Error {
  constructor(readonly reason: 'empty' | 'tooBig') { super(reason === 'empty' ? A.copy.empty : A.copy.tooBig); }
}

/** Sends one picture for a chat and returns its id. Throws an RpcError (the Mac's plain-words reason) or AttachmentLocalError. */
export async function putPhoneImage(call: AttachmentPutCall, input: { sessionId: string; bytes: Uint8Array }, uploadId: string = newNoteId()): Promise<{ id: string; type: PhoneAttachmentPutResult['type']; bytes: number }> {
  if (input.bytes.length === 0) throw new AttachmentLocalError('empty');
  if (input.bytes.length > A.maxBytes) throw new AttachmentLocalError('tooBig');
  const parts = Math.ceil(input.bytes.length / A.chunkBytes);
  for (let part = 0; part < parts; part += 1) {
    const slice = input.bytes.subarray(part * A.chunkBytes, Math.min(input.bytes.length, (part + 1) * A.chunkBytes));
    const r = await call('phone.attachment.put', { sessionId: input.sessionId, uploadId, part, parts, data: toBase64(slice) });
    if (part === parts - 1) {
      if (!r.id) throw new RpcError(RpcErrorCode.InternalError, A.copy.incomplete);
      return { id: r.id, type: r.type, bytes: r.bytes ?? input.bytes.length };
    }
  }
  throw new RpcError(RpcErrorCode.InternalError, A.copy.incomplete);
}

/** One plain sentence for a failure. A Mac from before pictures says to update IDX. */
export function attachmentErrorWords(err: unknown): string {
  if (err instanceof AttachmentLocalError) return err.message;
  if (err instanceof RpcError) {
    if (err.code === PHONE_COMPAT.notSupportedCode || err.code === RpcErrorCode.MethodNotFound) return PHONE_COMPAT.copy.needsFeature(featureSince('phone.attachments'));
    if (err.code === RpcErrorCode.Closed || err.code === RpcErrorCode.Timeout) return A.copy.incomplete;
    return plainFailure(err.message) ?? (err.message || A.copy.mac);
  }
  return A.copy.mac;
}

/** The `session.image` calls that show a message's pictures, in order (the position counts only the message's own pictures). */
export function imagePreviewParams(sessionId: string, message: Pick<Message, 'id' | 'parts'>): SessionImageParams[] {
  const out: SessionImageParams[] = [];
  let index = 0;
  for (const part of message.parts) if (part.type === 'image') { out.push({ id: sessionId, messageId: message.id, index }); index += 1; }
  return out;
}

/** A data address for an `<Image>` from a preview reply. */
export const previewDataUri = (r: SessionImageResult): string => `data:${r.mime};base64,${r.data}`;
