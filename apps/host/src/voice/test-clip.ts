import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VOICE_NOTES } from '@idx/protocol/config-voice';

const L = VOICE_NOTES.local;
const run = (file: string, args: readonly string[]): Promise<void> =>
  new Promise((resolve, reject) => { execFile(file, [...args], { timeout: L.timeoutMs, windowsHide: true }, (err) => (err ? reject(err) : resolve())); });

/**
 * A short spoken test clip made on this Mac: macOS's `say` writes it, `afconvert` turns it into 16 kHz mono WAV. Null when this
 * is not a Mac or either tool is missing. The temporary folder is private and is removed before returning.
 */
export async function makeTestClip(): Promise<Buffer | null> {
  if (process.platform !== 'darwin') return null;
  const dir = mkdtempSync(join(tmpdir(), 'idx-voice-test-'));
  try {
    const aiff = join(dir, 'clip.aiff');
    const wav = join(dir, 'clip.wav');
    await run('/usr/bin/say', ['-o', aiff, VOICE_NOTES.testPhrase]);
    await run(L.afconvert, ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', aiff, wav]);
    return readFileSync(wav);
  } catch { return null; } finally { rmSync(dir, { recursive: true, force: true }); }
}
