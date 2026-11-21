import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { Message, PhoneAttachmentPutParams, PhoneAttachmentPutResult, SessionImageParams, SessionImageResult } from '@idx/protocol/schemas';

/**
 * IDX-1113: pictures from a paired phone. The Mac checks everything: what the bytes are (magic numbers, never the phone's word), size, how many
 * a message may hold, how many a phone may add per hour, and who made an id. Bytes are written under a name this Mac picks, in the same image folder
 * the desktop composer uses (`<data dir>/screenshots/phone/`), and are handed to the agent as ordinary image paths by the guard. A phone never sends a path.
 */

const A = PHONE_REMOTE.attachments;
const COPY = A.copy;
type ImageType = (typeof A.types)[number];
const EXT: Readonly<Record<ImageType, string>> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'image/webp': 'webp' };

const fail = (message: string, reason: string, code: number = RpcErrorCode.InvalidParams): RpcError => new RpcError(code, message, { reason });

const HEIC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']);
/** The picture type of these bytes, from the file itself; null for anything else (a PDF, a script, an HTML page, an SVG). */
export function detectImageType(b: Uint8Array): ImageType | null {
  const at = (i: number, s: string): boolean => s.length + i <= b.length && [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && at(1, 'PNG') && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 12 && at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp';
  if (b.length >= 12 && at(4, 'ftyp') && HEIC_BRANDS.has(String.fromCharCode(b[8]!, b[9]!, b[10]!, b[11]!))) return 'image/heic';
  return null;
}

/**
 * A JPEG without its location. Drops every Exif and XMP block (GPS lives there) and IPTC, and keeps only the rotation (a one-entry Exif block),
 * so the photo still shows the right way up. Null when the file is not a well-formed JPEG.
 */
export function stripJpegMetadata(b: Buffer): Buffer | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const keep: Buffer[] = [b.subarray(0, 2)];
  let orientation = 0;
  let i = 2;
  let sawScan = false;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1]!;
    if (marker === 0xff) { i += 1; continue; }
    if (marker === 0xda) { sawScan = true; keep.push(b.subarray(i)); break; }
    if (marker === 0xd9) return null;
    const len = b.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > b.length) return null;
    const seg = b.subarray(i, i + 2 + len);
    const body = seg.subarray(4);
    const exif = marker === 0xe1 && body.subarray(0, 6).toString('latin1') === 'Exif\0\0';
    if (exif && orientation === 0) orientation = exifOrientation(body.subarray(6));
    if (marker === 0xe1 || marker === 0xed) { i += 2 + len; continue; } // Exif, XMP, IPTC: dropped
    keep.push(seg);
    i += 2 + len;
  }
  if (!sawScan) return null;
  if (orientation > 1 && orientation <= 8) {
    const seg = Buffer.alloc(36);
    seg.writeUInt16BE(0xffe1, 0); seg.writeUInt16BE(34, 2);
    seg.write('Exif\0\0', 4, 'latin1');
    seg.write('MM', 10, 'latin1'); seg.writeUInt16BE(0x002a, 12); seg.writeUInt32BE(8, 14); // TIFF header, first block at 8
    seg.writeUInt16BE(1, 18); seg.writeUInt16BE(0x0112, 20); seg.writeUInt16BE(3, 22); seg.writeUInt32BE(1, 24); seg.writeUInt16BE(orientation, 28); // one entry: rotation
    keep.splice(1, 0, seg);
  }
  return Buffer.concat(keep);
}

/** The rotation (1-8) in an Exif block's TIFF part; 0 when absent or unreadable. */
function exifOrientation(t: Buffer): number {
  if (t.length < 8) return 0;
  const le = t.toString('latin1', 0, 2) === 'II';
  if (!le && t.toString('latin1', 0, 2) !== 'MM') return 0;
  const u16 = (o: number): number => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const u32 = (o: number): number => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
  const ifd = u32(4);
  if (ifd + 2 > t.length) return 0;
  const n = u16(ifd);
  for (let k = 0; k < n && ifd + 2 + (k + 1) * 12 <= t.length; k += 1) {
    const e = ifd + 2 + k * 12;
    if (u16(e) === 0x0112) { const v = u16(e + 8); return v >= 1 && v <= 8 ? v : 0; }
  }
  return 0;
}

interface Entry { deviceId: string; sessionId: string; path: string; bytes: number; at: number; used: boolean }
interface Open { deviceId: string; sessionId: string; parts: Buffer[]; total: number; bytes: number; next: number; at: number }

export interface AttachmentDeps {
  /** The desktop composer's image folder (`<data dir>/screenshots`). */
  storeDir: string;
  now: () => number;
  log: (m: string, e?: unknown) => void;
  /** Whether this chat exists on this Mac. */
  hasSession: (id: string) => boolean;
  /** Tests: fixed ids. */
  newId?: (() => string) | undefined;
}

export type TakeResult = { ok: true; paths: string[] } | { ok: false; message: string };

export class PhoneAttachments {
  private readonly entries = new Map<string, Entry>();
  private readonly open = new Map<string, Open>();
  private readonly added = new Map<string, Array<{ at: number; bytes: number }>>();

  constructor(private readonly deps: AttachmentDeps) {}

  private unused(deviceId: string, sessionId: string): number {
    let n = 0;
    for (const e of this.entries.values()) if (!e.used && e.deviceId === deviceId && e.sessionId === sessionId) n += 1;
    return n;
  }

  private hourBytes(deviceId: string): number {
    const now = this.deps.now();
    const kept = (this.added.get(deviceId) ?? []).filter((x) => now - x.at < A.hourMs);
    this.added.set(deviceId, kept);
    return kept.reduce((s, x) => s + x.bytes, 0);
  }

  /** Forgets dead ids; a picture nobody sent is removed from disk (a sent one stays: the chat shows it). */
  private async sweep(): Promise<void> {
    const now = this.deps.now();
    for (const [id, e] of this.entries) {
      if (now - e.at <= A.idTtlMs) continue;
      this.entries.delete(id);
      if (!e.used) await unlink(e.path).catch(() => undefined);
    }
    for (const [k, o] of this.open) if (now - o.at > A.partIdleMs) this.open.delete(k);
  }

  async put(p: PhoneAttachmentPutParams): Promise<PhoneAttachmentPutResult> {
    await this.sweep();
    const key = `${p.deviceId}:${p.uploadId}`;
    const now = this.deps.now();
    if (!this.deps.hasSession(p.sessionId)) throw fail(COPY.unknownChat, 'unknownChat', RpcErrorCode.NotFound);
    const bytes = Buffer.from(p.data, 'base64');
    let up = this.open.get(key);
    if (p.part === 0) {
      if (up) this.open.delete(key);
      // Early refusals, before the rest of the picture is sent.
      if (this.unused(p.deviceId, p.sessionId) >= A.maxPerMessage) throw fail(COPY.tooMany, 'tooMany');
      if (this.hourBytes(p.deviceId) >= A.maxBytesPerHour) throw fail(COPY.hourly, 'hourly', RpcErrorCode.Conflict);
      if (bytes.length === 0) throw fail(COPY.empty, 'empty');
      if (bytes.length >= 12 && detectImageType(bytes) === null) throw fail(COPY.badType, 'badType');
      const mine = [...this.open.values()].filter((o) => o.deviceId === p.deviceId).sort((a, b) => a.at - b.at);
      while (mine.length >= A.maxOpenPerDevice) {
        const old = mine.shift()!;
        for (const [k, o] of this.open) if (o === old) this.open.delete(k);
      }
      up = { deviceId: p.deviceId, sessionId: p.sessionId, parts: [], total: p.parts, bytes: 0, next: 0, at: now };
      this.open.set(key, up);
    }
    if (!up || up.next !== p.part || up.total !== p.parts || up.sessionId !== p.sessionId) { this.open.delete(key); throw fail(COPY.incomplete, 'incomplete'); }
    up.parts.push(bytes);
    up.bytes += bytes.length;
    up.next += 1;
    up.at = now;
    if (up.bytes > A.maxBytes) { this.open.delete(key); throw fail(COPY.tooBig, 'tooBig'); }
    if (p.part < p.parts - 1) return { id: null, type: null, bytes: null };
    this.open.delete(key);
    return this.finish(p.deviceId, p.sessionId, Buffer.concat(up.parts), now);
  }

  private async finish(deviceId: string, sessionId: string, raw: Buffer, now: number): Promise<PhoneAttachmentPutResult> {
    if (raw.length === 0) throw fail(COPY.empty, 'empty');
    if (raw.length > A.maxBytes) throw fail(COPY.tooBig, 'tooBig');
    const type = detectImageType(raw);
    if (!type) throw fail(COPY.badType, 'badType');
    // Checked again: another piece of work may have used the room while this one arrived.
    if (this.unused(deviceId, sessionId) >= A.maxPerMessage) throw fail(COPY.tooMany, 'tooMany');
    if (this.hourBytes(deviceId) + raw.length > A.maxBytesPerHour) throw fail(COPY.hourly, 'hourly', RpcErrorCode.Conflict);
    let out = raw;
    if (type === 'image/jpeg') {
      const clean = stripJpegMetadata(raw);
      if (!clean) throw fail(COPY.badType, 'badType');
      out = clean;
    }
    const dir = join(this.deps.storeDir, A.subDir);
    const path = join(dir, `${randomUUID()}.${EXT[type]}`);
    try {
      await mkdir(dir, { recursive: true });
      const tmp = `${path}.part-${process.pid}`;
      await writeFile(tmp, out, { mode: 0o600 });
      await rename(tmp, path);
    } catch (err) {
      this.deps.log('phone picture could not be saved', err);
      throw fail(COPY.mac, 'failed', RpcErrorCode.InternalError);
    }
    const id = this.deps.newId?.() ?? `att_${randomUUID().replaceAll('-', '')}`;
    this.entries.set(id, { deviceId, sessionId, path, bytes: out.length, at: now, used: false });
    this.added.set(deviceId, [...(this.added.get(deviceId) ?? []), { at: now, bytes: raw.length }]);
    return { id, type, bytes: out.length };
  }

  /**
   * The paths for the ids a phone sends with a message: only ids this phone made for this chat, unused and not older than `idTtlMs`, at most
   * `maxPerMessage`, no repeats. All are checked first; then all are marked used. Never returns a path for anything else.
   */
  take(deviceId: string, sessionId: string, ids: readonly unknown[]): TakeResult {
    const now = this.deps.now();
    if (ids.length > A.maxPerMessage) return { ok: false, message: COPY.tooMany };
    const picked: Array<[string, Entry]> = [];
    for (const id of ids) {
      const e = typeof id === 'string' ? this.entries.get(id) : undefined;
      if (!e || e.used || e.deviceId !== deviceId || e.sessionId !== sessionId || now - e.at > A.idTtlMs || picked.some(([x]) => x === id)) return { ok: false, message: COPY.expired };
      picked.push([id as string, e]);
    }
    for (const [, e] of picked) e.used = true;
    return { ok: true, paths: picked.map(([, e]) => e.path) };
  }
}

/** Makes a JPEG of at most `edge` pixels on its longest side. Injected so tests never run a real tool. */
export type Resizer = (input: string, output: string, edge: number, quality: number) => Promise<void>;

/** The Mac's own `sips` (macOS built in; no extra dependency). Arguments are an array: no shell, no quoting. */
export const sipsResizer: Resizer = (input, output, edge, quality) => new Promise((ok, no) => {
  execFile('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality), '-Z', String(edge), input, '--out', output], { timeout: 20_000 }, (err) => (err ? no(err) : ok()));
});

export interface ImageDeps {
  storeDir: string;
  /** The message in this chat (undefined if there is none). */
  message: (sessionId: string, messageId: string) => Message | undefined;
  resize?: Resizer | undefined;
  log: (m: string, e?: unknown) => void;
}

/**
 * IDX-1113: a small preview of one picture in a chat, found by message and position (never by path), and only if the file sits in IDX's own
 * image folder. Reads the same chats `session.messages` lets a phone read.
 */
export async function imagePreview(d: ImageDeps, p: SessionImageParams): Promise<SessionImageResult> {
  const m = d.message(p.id, p.messageId);
  const part = m?.parts.filter((x) => x.type === 'image')[p.index];
  if (!part || part.type !== 'image') throw fail(COPY.noPreview, 'noPreview', RpcErrorCode.NotFound);
  let source: string;
  try {
    const [file, root] = await Promise.all([realpath(part.path), realpath(d.storeDir)]);
    if (!file.startsWith(root + sep)) throw new Error('outside the image folder');
    const st = await stat(file);
    if (!st.isFile() || st.size === 0 || st.size > PHONE_REMOTE.attachments.maxBytes * 4) throw new Error('not a usable file');
    source = file;
  } catch {
    throw fail(COPY.noPreview, 'noPreview', RpcErrorCode.NotFound);
  }
  const resize = d.resize ?? sipsResizer;
  const tmp = await mkdtemp(join(tmpdir(), 'idx-preview-'));
  try {
    const out = join(tmp, 'p.jpg');
    for (const quality of [70, 45, 25]) {
      await resize(source, out, A.previewLongEdgePx, quality);
      const bytes = await readFile(out);
      if (bytes.length > 0 && bytes.length <= A.previewMaxBytes) return { mime: 'image/jpeg', data: bytes.toString('base64') };
    }
  } catch (err) {
    d.log('phone picture preview failed', err);
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
  throw fail(COPY.noPreview, 'noPreview', RpcErrorCode.Conflict);
}
