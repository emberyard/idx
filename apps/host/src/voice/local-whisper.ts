import { execFile } from 'node:child_process';
import { accessSync, constants, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { VOICE_NOTES, type VoiceMime } from '@idx/protocol/config-voice';
import { primaryLangs, type Transcriber } from './voice-service.js';

const L = VOICE_NOTES.local;

/** whisper.cpp on this Mac: the command and the model file it would use. */
export interface LocalWhisper { binary: string; model: string }

const runnable = (p: string): boolean => { try { accessSync(p, constants.X_OK); return statSync(p).isFile(); } catch { return false; } };
const readable = (p: string): boolean => { try { accessSync(p, constants.R_OK); return statSync(p).isFile(); } catch { return false; } };
const expand = (p: string): string => (p.startsWith('~/') ? join(homedir(), p.slice(2)) : p);

/** The first `binary` on the usual Homebrew folders, then PATH. */
export function findBinary(name: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const dirs = [...L.searchDirs, ...(env.PATH ?? '').split(delimiter).filter(Boolean)];
  for (const d of dirs) { const p = join(d, name); if (runnable(p)) return p; }
  return null;
}

/**
 * A model the person already has: the configured file, else the largest `ggml-*.bin` in the usual folders (the
 * tiny test model Homebrew ships, `for-tests-*`, is never picked). IDX never downloads a model.
 */
export function findModel(modelPath: string | null): string | null {
  if (modelPath) return readable(expand(modelPath)) ? expand(modelPath) : null;
  let best: { path: string; size: number } | null = null;
  for (const raw of L.modelDirs) {
    const dir = expand(raw);
    let names: string[];
    try { names = readdirSync(dir); } catch { continue; }
    for (const n of names) {
      if (!/^ggml-.*\.bin$/.test(n) || n.startsWith('for-tests')) continue;
      const p = join(dir, n);
      try { const size = statSync(p).size; if (!best || size > best.size) best = { path: p, size }; } catch { /* gone */ }
    }
  }
  return best?.path ?? null;
}

export function findLocalWhisper(modelPath: string | null): LocalWhisper | null {
  const binary = findBinary(L.binary);
  if (!binary) return null;
  const model = findModel(modelPath);
  return model ? { binary, model } : null;
}

type Run = (file: string, args: readonly string[], timeoutMs: number) => Promise<string>;
const defaultRun: Run = (file, args, timeoutMs) => new Promise((resolve, reject) => {
  execFile(file, [...args], { timeout: timeoutMs, maxBuffer: L.maxBufferBytes, windowsHide: true }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
});

const EXT: Record<VoiceMime, string> = {
  'audio/mp4': 'm4a', 'audio/m4a': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/mpeg': 'mp3',
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/webm': 'webm', 'audio/ogg': 'ogg',
};
/** macOS's afconvert reads these; WebM and Ogg (Chrome, Firefox) need ffmpeg. */
const AFCONVERT_OK = new Set<VoiceMime>(['audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/aac', 'audio/mpeg', 'audio/wav', 'audio/x-wav']);

/** `en-US` → `en`; a `.en` model only speaks English; two or more languages → whisper detects per the audio (never forced to one); else the one language. */
export const whisperLang = (model: string, lang: string | undefined, langs?: readonly string[] | undefined): string => {
  if (/\.en[.-]/.test(model)) return 'en';
  const wanted = primaryLangs(lang, langs);
  return wanted.length === 1 ? wanted[0]! : 'auto';
};

/**
 * whisper.cpp on this Mac. The note goes into a private temporary folder (0700), is converted to 16 kHz mono WAV (afconvert, or
 * ffmpeg for WebM/Ogg), read by `whisper-cli`, and the folder is deleted in every case before the text is returned.
 */
export function localTranscriber(w: LocalWhisper, run: Run = defaultRun): Transcriber {
  return {
    async run({ bytes, mime, lang, langs }) {
      const dir = mkdtempSync(join(tmpdir(), 'idx-voice-'));
      try {
        const input = join(dir, `note.${EXT[mime]}`);
        const wav = join(dir, 'note16k.wav');
        writeFileSync(input, bytes, { mode: L.fileMode });
        const ffmpeg = AFCONVERT_OK.has(mime) && runnable(L.afconvert) ? null : findBinary(L.ffmpeg);
        if (ffmpeg) await run(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav], L.timeoutMs);
        else if (AFCONVERT_OK.has(mime)) await run(L.afconvert, ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', input, wav], L.timeoutMs);
        else throw new Error('no converter');
        const out = join(dir, 'note');
        await run(w.binary, ['-m', w.model, '-f', wav, '-l', whisperLang(w.model, lang, langs), '-nt', '-np', '-otxt', '-of', out], L.timeoutMs);
        return readFileSync(`${out}.txt`, 'utf8');
      } finally {
        try { rmSync(dir, { recursive: true, force: true }); } catch { /* the OS clears tmp later */ }
      }
    },
  };
}
