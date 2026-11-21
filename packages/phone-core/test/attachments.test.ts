import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { AttachmentLocalError, attachmentErrorWords, imagePreviewParams, putPhoneImage } from '../src/attachments.ts';

const A = PHONE_REMOTE.attachments;

describe('putPhoneImage', () => {
  it('sends pieces within the frame limit and returns the id from the last reply', async () => {
    const seen: Array<{ part: number; parts: number; len: number; uploadId: string }> = [];
    const bytes = new Uint8Array(A.chunkBytes * 2 + 5).fill(1);
    const r = await putPhoneImage(async (_m, p) => {
      seen.push({ part: p.part, parts: p.parts, len: p.data.length, uploadId: p.uploadId });
      return p.part === p.parts - 1 ? { id: 'att_9', type: 'image/png', bytes: bytes.length } : { id: null, type: null, bytes: null };
    }, { sessionId: 's1', bytes });
    expect(r.id).toBe('att_9');
    expect(seen.map((s) => s.part)).toEqual([0, 1, 2]);
    expect(new Set(seen.map((s) => s.uploadId)).size).toBe(1);
    for (const s of seen) expect(s.len).toBeLessThan(PHONE_REMOTE.limits.maxFrameBytes);
  });
  it('refuses an empty or oversize picture before sending anything', async () => {
    const never = async (): Promise<never> => { throw new Error('sent'); };
    await expect(putPhoneImage(never, { sessionId: 's1', bytes: new Uint8Array(0) })).rejects.toBeInstanceOf(AttachmentLocalError);
    await expect(putPhoneImage(never, { sessionId: 's1', bytes: new Uint8Array(A.maxBytes + 1) })).rejects.toBeInstanceOf(AttachmentLocalError);
  });
});

describe('words and previews', () => {
  it('says the Mac\'s own reason, or that the Mac needs an update', () => {
    expect(attachmentErrorWords(new RpcError(RpcErrorCode.InvalidParams, A.copy.badType))).toBe(A.copy.badType);
    expect(attachmentErrorWords(new RpcError(RpcErrorCode.MethodNotFound, 'x'))).toMatch(/Needs IDX .* on your Mac/);
  });
  it('lists a message\'s pictures by position', () => {
    const m = { id: 'm1', parts: [{ type: 'text' as const, text: 'a' }, { type: 'image' as const, path: '/x/1.png' }, { type: 'image' as const, path: '/x/2.png' }] };
    expect(imagePreviewParams('s1', m)).toEqual([{ id: 's1', messageId: 'm1', index: 0 }, { id: 's1', messageId: 'm1', index: 1 }]);
  });
});
