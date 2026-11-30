import { VOICE_NOTES } from '@idx/protocol/config-voice';
import { VoiceFailure, primaryLangs, type Transcriber } from './voice-service.js';

const A = VOICE_NOTES.assemblyai;

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body?: Uint8Array | string; redirect: 'manual'; signal: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;
type Sleep = (ms: number) => Promise<void>;

/**
 * AssemblyAI pre-recorded transcription (docs read 20 Nov 2026, see config-voice.ts): upload the bytes, ask for a transcript, poll
 * until it is done, then delete the transcript (which also removes the uploaded audio from their side). The key is read once per
 * note, goes only in the `authorization` header to api.assemblyai.com (no redirect is followed), and is never logged or returned.
 */
export function assemblyaiTranscriber(key: () => Promise<string>, opts: { fetch?: Fetch; sleep?: Sleep; deadlineMs?: number } = {}): Transcriber {
  const doFetch: Fetch = opts.fetch ?? ((url, init) => fetch(url, init as RequestInit) as unknown as ReturnType<Fetch>);
  const sleep: Sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const deadline = opts.deadlineMs ?? VOICE_NOTES.transcribeTimeoutMs - A.deadlineMarginMs;
  return {
    async run({ bytes, lang, langs }) {
      const k = await key();
      const headers = (extra: Record<string, string> = {}): Record<string, string> => ({ authorization: k, ...extra });
      const call = async (path: string, method: string, body?: Uint8Array | string, type?: string): Promise<{ status: number; body: Record<string, unknown> }> => {
        const res = await doFetch(`${A.base}${path}`, { method, headers: headers(type ? { 'content-type': type } : {}), ...(body !== undefined ? { body } : {}), redirect: 'manual', signal: AbortSignal.timeout(A.requestTimeoutMs) });
        if (res.status === A.http.unauthorized || res.status === A.http.forbidden) throw new VoiceFailure('keyRefused');
        if (A.http.noCredit.includes(res.status)) throw new VoiceFailure('noCredit');
        const b = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        return { status: res.status, body: b ?? {} };
      };
      const up = await call(A.uploadPath, 'POST', new Uint8Array(bytes), 'application/octet-stream');
      const audioUrl = up.body.upload_url;
      if (up.status !== A.http.ok || typeof audioUrl !== 'string') throw new Error(`upload ${up.status}`);
      // One language: pin it. Two or more: let the engine switch between the first two (a mixed English and Hindi note stays as
      // spoken, never translated). None: detect. `language_codes` cannot be combined with `language_code` or `language_detection`.
      const wanted = primaryLangs(lang, langs);
      const base = { audio_url: audioUrl, speech_models: A.speechModels, punctuate: true, format_text: true };
      const submit = (extra: Record<string, unknown>) => call(A.transcriptPath, 'POST', JSON.stringify({ ...base, ...extra }), 'application/json');
      let ask = await submit(wanted.length >= 2 ? { language_codes: wanted.slice(0, 2) } : wanted.length === 1 ? { language_code: wanted[0] } : { language_detection: true });
      // The engine refused the language list: once more with detection that allows switching, and no other language field.
      if (wanted.length >= 2 && ask.status === 400) ask = await submit({ language_detection: true, language_detection_options: { code_switching: true } });
      const id = ask.body.id;
      if (ask.status !== A.http.ok || typeof id !== 'string' || !/^[A-Za-z0-9-]{1,80}$/.test(id)) throw new Error(`submit ${ask.status}`);
      const started = Date.now();
      try {
        for (;;) {
          const got = await call(`${A.transcriptPath}/${id}`, 'GET');
          const st = got.body.status;
          if (st === 'completed') return typeof got.body.text === 'string' ? got.body.text : '';
          if (st === 'error') {
            const why = String(got.body.error ?? '');
            // "no spoken audio" / "does not appear to contain audio": the note had nothing to hear.
            if (/no spoken audio|contain audio|no speech/i.test(why)) throw new VoiceFailure('noSpeech');
            throw new Error('transcript error');
          }
          if (Date.now() - started > deadline) throw new Error('timeout');
          await sleep(A.pollMs);
        }
      } finally {
        // Nothing kept on their side either. Best effort: a failed delete is not the person's problem, and it is never retried with the audio.
        await call(`${A.transcriptPath}/${id}`, 'DELETE').catch(() => undefined);
      }
    },
  };
}
