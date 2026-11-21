import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { Message } from '@idx/protocol/schemas';
import { PhoneAttachments, detectImageType, imagePreview, stripJpegMetadata } from '../src/phone/attachments.js';
import { GUARD_COPY, guardCall } from '../src/phone/guard.js';

const A = PHONE_REMOTE.attachments;
const COPY = A.copy;

/** A tiny JPEG: start, an Exif block (rotation 6 + a fake GPS note), an XMP block, one scan, end. */
function jpeg(extra = Buffer.alloc(0)): Buffer {
  const tiff = Buffer.alloc(8 + 2 + 12 + 4);
  tiff.write('MM', 0, 'latin1'); tiff.writeUInt16BE(0x2a, 2); tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8); tiff.writeUInt16BE(0x0112, 10); tiff.writeUInt16BE(3, 12); tiff.writeUInt32BE(1, 14); tiff.writeUInt16BE(6, 18);
  const exifBody = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, Buffer.from('GPSLatitude=12.97')]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, exifBody.length + 2 >> 8, (exifBody.length + 2) & 255]), exifBody]);
  const xmpBody = Buffer.from('http://ns.adobe.com/xap/1.0/\0<exif:GPSLongitude>77.59</exif:GPSLongitude>', 'latin1');
  const xmp = Buffer.concat([Buffer.from([0xff, 0xe1, xmpBody.length + 2 >> 8, (xmpBody.length + 2) & 255]), xmpBody]);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, xmp, sos, Buffer.from('scan-data'), extra, Buffer.from([0xff, 0xd9])]);
}
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = (size: number): Buffer => Buffer.concat([PNG_HEAD, Buffer.alloc(Math.max(0, size - PNG_HEAD.length), 7)]);
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(8)]);
const heic = Buffer.concat([Buffer.alloc(4), Buffer.from('ftypheic'), Buffer.alloc(8)]);

let dir: string;
let now: number;
let n: number;
let u = 0;
let svc: PhoneAttachments;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-phone-att-')));
  now = 1_000_000; n = 0;
  svc = new PhoneAttachments({ storeDir: dir, now: () => now, log: () => undefined, hasSession: (id) => id !== 'gone', newId: () => `att_${(n += 1)}` });
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

/** Sends a whole picture the way the phone does (pieces of `chunkBytes`). */
async function putAll(bytes: Buffer, o: { deviceId?: string; sessionId?: string; uploadId?: string } = {}) {
  const parts = Math.ceil(bytes.length / A.chunkBytes);
  let last;
  const uploadId = o.uploadId ?? `up${(u += 1)}xxxxxxxx`;
  for (let part = 0; part < parts; part += 1) {
    last = await svc.put({ deviceId: o.deviceId ?? 'dev1', sessionId: o.sessionId ?? 's1', uploadId, part, parts, data: bytes.subarray(part * A.chunkBytes, (part + 1) * A.chunkBytes).toString('base64') });
  }
  return last!;
}
const reason = (p: Promise<unknown>): Promise<unknown> => p.then(() => 'ok', (e: { data?: { reason?: string } }) => e.data?.reason);

describe('picture types are read from the bytes', () => {
  it('knows JPEG, PNG, WebP and HEIC, and nothing else', () => {
    expect(detectImageType(jpeg())).toBe('image/jpeg');
    expect(detectImageType(png(40))).toBe('image/png');
    expect(detectImageType(webp)).toBe('image/webp');
    expect(detectImageType(heic)).toBe('image/heic');
    expect(detectImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(detectImageType(Buffer.from('%PDF-1.7 .......'))).toBeNull();
    expect(detectImageType(Buffer.from('GIF89a......'))).toBeNull();
    expect(detectImageType(Buffer.concat([Buffer.alloc(4), Buffer.from('ftypavif'), Buffer.alloc(8)]))).toBeNull();
  });
});

describe('phone.attachment.put', () => {
  it('saves a picture under a name the Mac picks, without its location, and answers an opaque id', async () => {
    const r = await putAll(jpeg());
    expect(r).toMatchObject({ id: 'att_1', type: 'image/jpeg' });
    const files = readdirSync(join(dir, A.subDir));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^[0-9a-f-]{36}\.jpg$/);
    const saved = readFileSync(join(dir, A.subDir, files[0]!));
    expect(saved.includes('GPSLatitude')).toBe(false);
    expect(saved.includes('GPSLongitude')).toBe(false);
    expect(saved.includes('scan-data')).toBe(true);
    // the rotation survives (a one-entry Exif block)
    expect(saved.includes(Buffer.from('Exif\0\0', 'latin1'))).toBe(true);
    expect(detectImageType(saved)).toBe('image/jpeg');
  });

  it('keeps PNG, WebP and HEIC as they are', async () => {
    expect((await putAll(png(2000))).type).toBe('image/png');
    expect((await putAll(webp)).type).toBe('image/webp');
    expect((await putAll(heic)).type).toBe('image/heic');
  });

  it('takes a big picture in pieces and answers the id only on the last', async () => {
    const big = png(A.chunkBytes * 2 + 10);
    const parts = 3;
    const first = await svc.put({ deviceId: 'dev1', sessionId: 's1', uploadId: 'upload-big-1', part: 0, parts, data: big.subarray(0, A.chunkBytes).toString('base64') });
    expect(first).toEqual({ id: null, type: null, bytes: null });
    await svc.put({ deviceId: 'dev1', sessionId: 's1', uploadId: 'upload-big-1', part: 1, parts, data: big.subarray(A.chunkBytes, 2 * A.chunkBytes).toString('base64') });
    const last = await svc.put({ deviceId: 'dev1', sessionId: 's1', uploadId: 'upload-big-1', part: 2, parts, data: big.subarray(2 * A.chunkBytes).toString('base64') });
    expect(last.id).toBe('att_1');
    expect(last.bytes).toBe(big.length);
  });

  it('refuses a piece that is out of order', async () => {
    expect(await reason(svc.put({ deviceId: 'dev1', sessionId: 's1', uploadId: 'upload-ord-1', part: 1, parts: 2, data: png(50).toString('base64') }))).toBe('incomplete');
  });

  it('refuses anything that is not a picture, whatever the phone calls it', async () => {
    expect(await reason(putAll(Buffer.from('<html><script>alert(1)</script></html>')))).toBe('badType');
    expect(await reason(putAll(Buffer.from('#!/bin/sh\nrm -rf ~\n')))).toBe('badType');
    expect(await reason(putAll(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')))).toBe('badType');
    expect(readdirSync(dir)).toEqual([]);
  });

  it('refuses a broken JPEG and an empty file', async () => {
    expect(await reason(putAll(Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1, 2, 3, 4, 5, 6, 7, 8])))).toBe('badType');
    expect(await reason(svc.put({ deviceId: 'dev1', sessionId: 's1', uploadId: 'upload-empty-1', part: 0, parts: 1, data: '' }))).toBe('empty');
  });

  it('refuses a picture over 8 MB and keeps nothing', async () => {
    expect(await reason(putAll(png(A.maxBytes + 1)))).toBe('tooBig');
    expect(await reason(putAll(png(A.maxBytes)))).toBe('ok');
  });

  it('allows 6 unused pictures per chat for a phone and refuses the 7th; another chat or phone has its own room', async () => {
    for (let i = 0; i < 6; i += 1) expect((await putAll(png(100))).id).toBeTruthy();
    expect(await reason(putAll(png(100)))).toBe('tooMany');
    expect(await reason(putAll(png(100), { sessionId: 's2' }))).toBe('ok');
    expect(await reason(putAll(png(100), { deviceId: 'dev2' }))).toBe('ok');
  });

  it('frees the room when pictures are sent', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 6; i += 1) ids.push((await putAll(png(100))).id!);
    expect(svc.take('dev1', 's1', ids).ok).toBe(true);
    expect(await reason(putAll(png(100)))).toBe('ok');
  });

  it('allows 40 MB per phone in a rolling hour', async () => {
    for (let i = 0; i < 5; i += 1) {
      const id = (await putAll(png(A.maxBytes))).id!;
      svc.take('dev1', 's1', [id]); // sent, so the per-message room is free again
    }
    expect(await reason(putAll(png(1000)))).toBe('hourly');
    // another phone is not affected
    expect(await reason(putAll(png(1000), { deviceId: 'dev2' }))).toBe('ok');
    now += A.hourMs + 1;
    expect(await reason(putAll(png(1000)))).toBe('ok');
  });

  it('refuses a chat this Mac does not have', async () => {
    expect(await reason(putAll(png(100), { sessionId: 'gone' }))).toBe('unknownChat');
  });

  it('drops pictures nobody sent after 15 minutes, and keeps sent ones on disk', async () => {
    const a = await putAll(png(100));
    const b = await putAll(png(100));
    svc.take('dev1', 's1', [b.id!]);
    now += A.idTtlMs + 1;
    await putAll(png(100), { sessionId: 's2' }); // any call sweeps
    expect(readdirSync(join(dir, A.subDir))).toHaveLength(2); // b (sent) and the new one; a is gone
    expect(a.id).toBeTruthy();
  });

  it('limits pictures being received at once per phone', async () => {
    for (let i = 0; i < 3; i += 1) await svc.put({ deviceId: 'dev1', sessionId: 's1', uploadId: `upload-open-${i}`, part: 0, parts: 2, data: png(100).toString('base64') });
    // the oldest was dropped to make room: its second piece is refused
    expect(await reason(svc.put({ deviceId: 'dev1', sessionId: 's1', uploadId: 'upload-open-0', part: 1, parts: 2, data: png(100).toString('base64') }))).toBe('incomplete');
  });
});

describe('ids belong to the phone and chat that made them', () => {
  it('a second phone cannot use another phone\'s id', async () => {
    const { id } = await putAll(png(100));
    expect(svc.take('dev2', 's1', [id])).toEqual({ ok: false, message: COPY.expired });
    expect(svc.take('dev1', 's1', [id]).ok).toBe(true);
  });
  it('another chat cannot use the id', async () => {
    const { id } = await putAll(png(100));
    expect(svc.take('dev1', 's2', [id])).toEqual({ ok: false, message: COPY.expired });
  });
  it('an id works once', async () => {
    const { id } = await putAll(png(100));
    expect(svc.take('dev1', 's1', [id]).ok).toBe(true);
    expect(svc.take('dev1', 's1', [id])).toEqual({ ok: false, message: COPY.expired });
  });
  it('an id is dead after 15 minutes', async () => {
    const { id } = await putAll(png(100));
    now += A.idTtlMs - 1;
    expect(svc.take('dev1', 's1', [id]).ok).toBe(true);
    const { id: late } = await putAll(png(100));
    now += A.idTtlMs + 1;
    expect(svc.take('dev1', 's1', [late])).toEqual({ ok: false, message: COPY.expired });
  });
  it('a bad id in the list uses none of the others; repeats and non-ids are refused', async () => {
    const a = await putAll(png(100));
    expect(svc.take('dev1', 's1', [a.id, 'att_nope']).ok).toBe(false);
    expect(svc.take('dev1', 's1', [a.id, a.id]).ok).toBe(false);
    expect(svc.take('dev1', 's1', [a.id, 42]).ok).toBe(false);
    expect(svc.take('dev1', 's1', [{ path: '/etc/passwd' }]).ok).toBe(false);
    expect(svc.take('dev1', 's1', [a.id]).ok).toBe(true);
  });
  it('more than 6 ids in one message is refused', () => {
    expect(svc.take('dev1', 's1', ['1', '2', '3', '4', '5', '6', '7'])).toEqual({ ok: false, message: COPY.tooMany });
  });
});

describe('guard: session.send from a phone', () => {
  const noFolders = async (): Promise<string[]> => [];
  const ctx = (extra: object = {}) => ({ folders: noFolders, caller: { deviceId: 'dev1', origin: undefined }, attachments: { take: (d: string, s: string, ids: readonly unknown[]) => svc.take(d, s, ids) }, ...extra });

  it('turns this phone\'s ids into image paths and marks the message as from the phone', async () => {
    const { id } = await putAll(png(100));
    const g = await guardCall('session.send', { id: 's1', input: { text: 'look', attachments: [id] } }, ctx());
    expect(g.ok).toBe(true);
    if (!g.ok) return;
    const input = (g.params as { input: { text: string; images: string[]; via: string; attachments?: unknown } }).input;
    expect(input.via).toBe('phone');
    expect(input.attachments).toBeUndefined();
    expect(input.images).toHaveLength(1);
    expect(input.images[0]!.startsWith(join(dir, A.subDir))).toBe(true);
    expect(existsSync(input.images[0]!)).toBe(true);
  });
  it('still refuses a raw list of images, with or without ids', async () => {
    const { id } = await putAll(png(100));
    expect(await guardCall('session.send', { id: 's1', input: { text: 'x', images: ['/etc/passwd'] } }, ctx())).toMatchObject({ ok: false, message: GUARD_COPY.images });
    expect(await guardCall('session.send', { id: 's1', input: { text: 'x', images: ['/etc/passwd'], attachments: [id] } }, ctx())).toMatchObject({ ok: false, message: GUARD_COPY.images });
    expect(svc.take('dev1', 's1', [id]).ok).toBe(true); // the refused call used nothing
  });
  it('refuses another phone\'s id, a used id, an expired id and an id for another chat', async () => {
    const { id } = await putAll(png(100));
    const other = ctx({ caller: { deviceId: 'dev2', origin: undefined } });
    expect(await guardCall('session.send', { id: 's1', input: { text: 'x', attachments: [id] } }, other)).toMatchObject({ ok: false, message: COPY.expired });
    expect(await guardCall('session.send', { id: 's2', input: { text: 'x', attachments: [id] } }, ctx())).toMatchObject({ ok: false, message: COPY.expired });
    expect((await guardCall('session.send', { id: 's1', input: { text: 'x', attachments: [id] } }, ctx())).ok).toBe(true);
    expect(await guardCall('session.send', { id: 's1', input: { text: 'x', attachments: [id] } }, ctx())).toMatchObject({ ok: false, message: COPY.expired });
    const { id: late } = await putAll(png(100));
    now += A.idTtlMs + 1;
    expect(await guardCall('session.send', { id: 's1', input: { text: 'x', attachments: [late] } }, ctx())).toMatchObject({ ok: false, message: COPY.expired });
  });
  it('refuses attachments that are not a list, or when this Mac holds none', async () => {
    expect(await guardCall('session.send', { id: 's1', input: { text: 'x', attachments: 'att_1' } }, ctx())).toMatchObject({ ok: false });
    expect(await guardCall('session.send', { id: 's1', input: { text: 'x', attachments: ['a'] } }, { folders: noFolders, caller: { deviceId: 'dev1', origin: undefined } })).toMatchObject({ ok: false, message: GUARD_COPY.attachments });
  });
  it('sends text as before when there are no pictures', async () => {
    expect(await guardCall('session.send', { id: 's1', input: { text: 'hi', attachments: [] } }, ctx())).toEqual({ ok: true, params: { id: 's1', input: { text: 'hi', via: 'phone' } } });
  });
  it('phone.attachment.put is allowed and always carries the calling phone\'s id', async () => {
    const g = await guardCall('phone.attachment.put', { deviceId: 'someone-else', sessionId: 's1', uploadId: 'upload-x-1', part: 0, parts: 1, data: '' }, ctx());
    expect(g).toMatchObject({ ok: true, params: { deviceId: 'dev1', sessionId: 's1' } });
    expect(await guardCall('phone.attachment.put', {}, { folders: noFolders })).toMatchObject({ ok: false });
    expect(PHONE_REMOTE.methods).toContain('phone.attachment.put');
    expect(PHONE_REMOTE.deviceScoped).toContain('phone.attachment.put');
  });
});

describe('stripJpegMetadata', () => {
  it('returns null for something that is not a whole JPEG', () => {
    expect(stripJpegMetadata(Buffer.from('nope'))).toBeNull();
    expect(stripJpegMetadata(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
  });
  it('drops Exif, XMP and IPTC and keeps the rest', () => {
    const clean = stripJpegMetadata(jpeg())!;
    expect(clean.includes('GPSLatitude')).toBe(false);
    expect(clean.includes('xap')).toBe(false);
    expect(clean.includes('scan-data')).toBe(true);
  });
});

describe('session.image: a small preview of a chat picture', () => {
  const store = (): string => join(dir, 'screenshots');
  const msg = (paths: string[]): Message => ({ id: 'm1', sessionId: 's1', role: 'user', ts: 1, parts: [{ type: 'text', text: 'hi' }, ...paths.map((path) => ({ type: 'image' as const, path }))] });
  const fakeResize = async (_in: string, out: string, edge: number): Promise<void> => { writeFileSync(out, Buffer.from([0xff, 0xd8, 0xff, 0xd9, edge & 255])); };

  it('returns a JPEG for a picture in IDX\'s image folder, found by message and position', async () => {
    mkdirSync(store(), { recursive: true });
    const file = join(store(), 'a.png'); writeFileSync(file, png(500));
    const d = { storeDir: store(), message: (s: string, m: string) => (s === 's1' && m === 'm1' ? msg([file]) : undefined), resize: fakeResize, log: () => undefined };
    const r = await imagePreview(d, { id: 's1', messageId: 'm1', index: 0 });
    expect(r.mime).toBe('image/jpeg');
    expect(Buffer.from(r.data, 'base64')[0]).toBe(0xff);
  });
  it('refuses a missing message, a position with no picture, another chat\'s message and a file outside the image folder', async () => {
    mkdirSync(store(), { recursive: true });
    const inside = join(store(), 'a.png'); writeFileSync(inside, png(500));
    const outside = join(dir, 'secret.png'); writeFileSync(outside, png(500));
    const link = join(store(), 'link.png'); symlinkSync(outside, link);
    const d = { storeDir: store(), message: (s: string, m: string) => (s === 's1' && m === 'm1' ? msg([inside, outside, link]) : undefined), resize: fakeResize, log: () => undefined };
    expect(await reason(imagePreview(d, { id: 's1', messageId: 'nope', index: 0 }))).toBe('noPreview');
    expect(await reason(imagePreview(d, { id: 's2', messageId: 'm1', index: 0 }))).toBe('noPreview');
    expect(await reason(imagePreview(d, { id: 's1', messageId: 'm1', index: 3 }))).toBe('noPreview');
    expect(await reason(imagePreview(d, { id: 's1', messageId: 'm1', index: 1 }))).toBe('noPreview');
    expect(await reason(imagePreview(d, { id: 's1', messageId: 'm1', index: 2 }))).toBe('noPreview'); // a link out of the folder
    expect(await reason(imagePreview(d, { id: 's1', messageId: 'm1', index: 0 }))).toBe('ok');
  });
  it('tries a lower quality when the preview is too big, then gives up', async () => {
    mkdirSync(store(), { recursive: true });
    const file = join(store(), 'a.png'); writeFileSync(file, png(500));
    const seen: number[] = [];
    const big = async (_i: string, out: string, _e: number, q: number): Promise<void> => { seen.push(q); writeFileSync(out, Buffer.alloc(q > 30 ? A.previewMaxBytes + 1 : 10, 1)); };
    const d = { storeDir: store(), message: () => msg([file]), resize: big, log: () => undefined };
    expect((await imagePreview(d, { id: 's1', messageId: 'm1', index: 0 })).data.length).toBeGreaterThan(0);
    expect(seen).toEqual([70, 45, 25]);
    const never = async (_i: string, out: string): Promise<void> => { writeFileSync(out, Buffer.alloc(A.previewMaxBytes + 1, 1)); };
    expect(await reason(imagePreview({ ...d, resize: never }, { id: 's1', messageId: 'm1', index: 0 }))).toBe('noPreview');
  });
  it.runIf(process.platform === 'darwin')('makes a real JPEG with the Mac\'s own tool', async () => {
    mkdirSync(store(), { recursive: true });
    const file = join(store(), 'one.png');
    writeFileSync(file, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    const r = await imagePreview({ storeDir: store(), message: () => msg([file]), log: () => undefined }, { id: 's1', messageId: 'm1', index: 0 });
    expect(Buffer.from(r.data, 'base64').subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  });
});
