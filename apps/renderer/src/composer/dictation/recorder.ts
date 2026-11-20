import { DICTATION, VOICE_NOTES, voiceParts, type VoiceMime } from '@idx/protocol/config-voice';
import type { CallOptions, HostClient } from '../../host/rpc';
import { DictationError, type DictationRecorder } from './controller';

/** One finished recording, ready for the Mac. */
export interface Recording { bytes: Uint8Array; mime: VoiceMime; durationMs: number }

/** Recorder formats Chromium writes, best first (the bytes are turned into WAV after, so any of them works). */
const RECORDER_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

/**
 * Opens the microphone and starts recording. The browser's recorder keeps the audio compressed while it runs; `stop` decodes it and
 * writes 16 kHz mono WAV, the format the Mac's speech engine reads without converting. The level meter reads the same stream.
 */
export async function openMicRecorder(): Promise<DictationRecorder> {
  const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
  if (!media?.getUserMedia || typeof MediaRecorder === 'undefined') throw new DictationError('micMissing');
  const stream = await media.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const wave = new Float32Array(analyser.fftSize);
  const type = RECORDER_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: VOICE_NOTES.bitsPerSecond * 2 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
  rec.start(1000);
  const started = performance.now();
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    for (const t of stream.getTracks()) t.stop();
    void ctx.close().catch(() => undefined);
  };
  return {
    level() {
      if (closed) return 0;
      analyser.getFloatTimeDomainData(wave);
      let sum = 0;
      for (const v of wave) sum += v * v;
      // Speech sits around 0.02–0.2 RMS; a square root lifts quiet speech so the meter moves when the person talks normally.
      return Math.min(1, Math.sqrt(Math.sqrt(sum / wave.length)) * 1.6);
    },
    async stop() {
      const durationMs = performance.now() - started;
      await new Promise<void>((resolve) => {
        if (rec.state === 'inactive') { resolve(); return; }
        rec.onstop = () => resolve();
        rec.stop();
      });
      close();
      const blob = new Blob(chunks, { type: rec.mimeType || type || 'audio/webm' });
      chunks.length = 0;
      if (durationMs < VOICE_NOTES.minMs) return { bytes: new Uint8Array(0), mime: DICTATION.mime, durationMs };
      const bytes = await toWav(await blob.arrayBuffer());
      return { bytes, mime: DICTATION.mime, durationMs };
    },
    cancel() {
      try { if (rec.state !== 'inactive') rec.stop(); } catch { /* already stopped */ }
      chunks.length = 0;
      close();
    },
  };
}

/** Decodes any recorded audio and writes it as 16 kHz mono 16-bit WAV. */
export async function toWav(encoded: ArrayBuffer): Promise<Uint8Array> {
  // Decoding in a context at the target rate resamples on the way in.
  const ctx = new OfflineAudioContext(1, 1, DICTATION.sampleRate);
  const audio = await ctx.decodeAudioData(encoded);
  const n = audio.length;
  const mono = new Float32Array(n);
  for (let c = 0; c < audio.numberOfChannels; c += 1) {
    const ch = audio.getChannelData(c);
    for (let i = 0; i < n; i += 1) mono[i]! += ch[i]! / audio.numberOfChannels;
  }
  return encodeWav(mono, audio.sampleRate);
}

/** PCM samples (−1…1) as a 16-bit mono WAV file. */
export function encodeWav(samples: Float32Array, rate: number): Uint8Array {
  const out = new Uint8Array(44 + samples.length * 2);
  const v = new DataView(out.buffer);
  const ascii = (at: number, s: string) => { for (let i = 0; i < s.length; i += 1) v.setUint8(at + i, s.charCodeAt(i)); };
  ascii(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); ascii(8, 'WAVE');
  ascii(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  ascii(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return out;
}

/** Base64 of a byte range, built in slices so a large piece never overflows the argument list. */
export function base64Of(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(bin);
}

const noteId = (): string => `d${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')}`;

/**
 * Sends a recording to the Mac in `VOICE_NOTES.chunkBytes` pieces (the same `voice.transcribe` the phones use) and returns the text.
 * A recording past the Mac's size limit is refused here, before anything is sent.
 */
export async function transcribeOnHost(client: Pick<HostClient, 'call'>, rec: Recording, signal: AbortSignal, lang?: string): Promise<string> {
  if (rec.bytes.length === 0) throw new DictationError('noSpeech');
  if (rec.bytes.length > VOICE_NOTES.maxBytes) throw new DictationError('failed');
  const parts = voiceParts(rec.bytes.length);
  const id = noteId();
  const durationMs = Math.min(Math.round(rec.durationMs), VOICE_NOTES.maxDurationMs);
  for (let part = 0; part < parts; part += 1) {
    if (signal.aborted) throw new DictationError('failed');
    const slice = rec.bytes.subarray(part * VOICE_NOTES.chunkBytes, Math.min(rec.bytes.length, (part + 1) * VOICE_NOTES.chunkBytes));
    const last = part === parts - 1;
    const options: CallOptions | undefined = last ? { timeoutMs: VOICE_NOTES.transcribeTimeoutMs } : undefined;
    const r = await client.call('voice.transcribe', { noteId: id, part, parts, mime: rec.mime, data: base64Of(slice), durationMs, ...(lang ? { lang } : {}) }, options);
    if (last) {
      if (!r?.text) throw new DictationError('noSpeech');
      return r.text;
    }
  }
  throw new DictationError('noSpeech');
}
