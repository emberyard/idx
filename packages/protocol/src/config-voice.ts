/**
 * IDX-1247: voice notes from the phone. The phone records a note; the iPhone app writes it down on the phone itself when it
 * can (Apple's on-device speech), otherwise (and always from the phone web app) the audio goes over the paired phone's own
 * socket to the Mac, which writes it down there and forgets the audio. The text lands in the message box for review;
 * nothing is sent on its own unless the person turned on "Send voice notes straight away" on that phone.
 *
 * The Mac's engines: AssemblyAI (the key is sealed in the Mac's secret store, read for one request, never logged, never sent
 * to a phone) or whisper.cpp on this Mac (`whisper-cli` and a model file the person already has). One file (not config.ts)
 * so parallel work does not collide. Browser-safe: imports nothing.
 */

export const VOICE_NOTES = {
  /** Settings ▸ Data and about ▸ Labs switch: it starts a process (whisper.cpp) and talks to a new host (AssemblyAI). Ships On; Off stops both at once. */
  labId: 'phone.voice-notes',
  /** The phone compat feature id (PHONE_COMPAT.features). */
  featureId: 'voice.notes',
  /** Host `settings` row holding `{ engine, ref, modelPath }` (the key itself is only a secret-store ref). */
  settingsKey: 'voice:config',
  /** Longest note. The recorder stops itself here. */
  maxSeconds: 300,
  maxDurationMs: 300_000,
  /** A phone's clock may run a little past the limit before its recorder stops. */
  durationSlackMs: 5_000,
  /** The window `perHour` counts over. */
  hourMs: 3_600_000,
  /** The Settings Test clip: said by the Mac's own voice (`say`), one short sentence, well under a minute of audio. */
  testPhrase: 'Testing one two three. This is a short speech test.',
  /** A note shorter than this is treated as a slip of the finger: nothing is sent and nothing is said. */
  minMs: 600,
  /**
   * Largest note the Mac accepts: 5 min of the iPhone app's 16 kHz 16-bit mono WAV is 9.6 MB (the web's 32 kbit/s AAC is about 1.2 MB).
   */
  maxBytes: 10 * 1024 * 1024,
  /** One piece of a note per call: base64 of this many bytes stays well under the phone socket's 1 MB frame limit. */
  chunkBytes: 512 * 1024,
  /** Bit rate the phones ask their recorder for (speech, mono). */
  bitsPerSecond: 32_000,
  /** A note whose pieces stop arriving for this long is dropped from memory. */
  partIdleMs: 60_000,
  /** Notes being received at once (across phones); a new one past this drops the oldest. */
  maxOpenNotes: 4,
  /** Notes turned into text per hour on this Mac (a runaway loop on a phone must not run up a bill on the person's key). */
  perHour: 60,
  /** The phone waits this long for the text of the last piece (a 5-minute note can take a while). */
  transcribeTimeoutMs: 150_000,
  /** Accepted audio types (what Safari and the iPhone recorder produce, plus the common ones). */
  mimes: ['audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/aac', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/webm', 'audio/ogg'] as const,
  /** Longest text returned (a 5-minute note is far below this). */
  maxTextChars: 20_000,
  /** The Mac's engine choice. `auto` = AssemblyAI when a key is saved, else whisper.cpp when it is on this Mac. */
  engines: ['auto', 'assemblyai', 'local'] as const,
  assemblyai: {
    /**
     * Docs read 20 Nov 2026 (https://www.assemblyai.com/docs/pre-recorded-audio/api-reference/files/upload.md, …/transcripts/submit.md,
     * …/check-transcript-status.md, …/transcripts/delete.md, …/select-the-speech-model.md, https://www.assemblyai.com/pricing.md).
     * `DELETE /v2/transcript/{id}` also deletes the uploaded audio at once. Price then: assemblyai-stt-3-7 $0.21/h, universal-2 $0.15/h.
     */
    base: 'https://api.assemblyai.com',
    uploadPath: '/v2/upload',
    transcriptPath: '/v2/transcript',
    /**
     * Model priority list sent as `speech_models` (the first one that supports the language is used). assemblyai-stt-3-7 (32 languages,
     * code-switching) first, universal-2 (99 languages) for the rest. Models change often; this is the one place to update.
     */
    speechModels: ['assemblyai-stt-3-7', 'universal-2'] as readonly string[],
    pollMs: 1000,
    /** The poll loop gives up this long before the phone stops waiting, so the transcript is still deleted. */
    deadlineMarginMs: 10_000,
    http: { ok: 200, unauthorized: 401, forbidden: 403, /** Payment required, too many requests (the docs list 429 but not a credit code): both read as "out of credit or over its limit". */ noCredit: [402, 429] as readonly number[] },
    requestTimeoutMs: 30_000,
    maxKeyChars: 200,
  },
  local: {
    /** whisper.cpp's command (Homebrew `whisper-cpp`). Looked up on these folders and PATH. */
    binary: 'whisper-cli',
    searchDirs: ['/opt/homebrew/bin', '/usr/local/bin'] as readonly string[],
    /** Folders searched for a `ggml-*.bin` model when none is set (the person's own downloads; IDX never downloads one). */
    modelDirs: ['~/.cache/whisper.cpp', '~/.cache/whisper', '~/Library/Application Support/whisper.cpp', '/opt/homebrew/share/whisper-cpp/models', '~/.cache/hyperframes/whisper/models'] as readonly string[],
    /** Converters to 16 kHz mono WAV (whisper.cpp's input): macOS's own afconvert first, ffmpeg for WebM/Ogg. */
    afconvert: '/usr/bin/afconvert',
    ffmpeg: 'ffmpeg',
    timeoutMs: 120_000,
    maxPathChars: 1024,
    maxBufferBytes: 4 * 1024 * 1024,
    /** The note's temporary copy: owner read/write only. */
    fileMode: 0o600,
  },
  copy: {
    /** Phone: the mic button and the recorder. */
    record: 'Record a voice note',
    recording: 'Recording',
    stop: 'Done',
    cancel: 'Cancel',
    holdHint: 'Slide left to cancel',
    slideCancel: 'Release to cancel',
    working: 'Turning your voice into text…',
    /** IDX-1113: the phone's recording row after Done, and the one muted line saying who wrote the note down. */
    writing: 'Writing it down…',
    wroteOnPhone: 'Written down on this iPhone',
    wroteByMac: 'Written down by your Mac',
    /** Phone Settings: which engine turns a note into text. */
    engineTitle: 'Write down with',
    enginePhone: 'This iPhone (works offline)',
    engineMac: 'The Mac (better accuracy)',
    engineHint: 'If your Mac cannot, the note is written down on this iPhone.',
    onPhone: 'On this iPhone',
    onMac: 'On your Mac',
    /** The one muted line when the Mac could not write the note down and this iPhone did (the reason follows). */
    fellBack: (why: string): string => `Written down on this iPhone. ${why}`,
    tryAgain: 'Try again',
    dismiss: 'Dismiss',
    /** Phone setting (per phone). */
    sendStraightAway: 'Send voice notes straight away',
    sendStraightAwayHint: 'Off: the text waits in the message box so you can check it first.',
    errors: {
      micDenied: 'The microphone is off for this app. Allow it in iPhone Settings ▸ IDX to record a voice note.',
      micDeniedWeb: 'The microphone is blocked for this page. Allow it in Safari (aA ▸ Website Settings), then try again.',
      micMissing: 'This browser cannot record audio. Use the iPhone app or Safari.',
      noSpeech: 'No speech heard. Try again a little closer to the phone.',
      unreachable: 'Can\'t reach your Mac, so the note was not turned into text. Try again when it is back.',
      off: 'Voice notes are off on your Mac. Turn on Settings ▸ Data and about ▸ Labs ▸ Voice notes from the phone.',
      noEngine: 'Your Mac has no speech key yet. Add one on the Mac in Settings ▸ Phone ▸ Voice notes.',
      locked: 'Your Mac\'s saved keys are locked. Open IDX on the Mac, then try again.',
      keyRefused: 'The speech provider refused the key saved on your Mac. Check the key in Settings ▸ Phone ▸ Voice notes.',
      noCredit: 'The speech provider says the account is out of credit or over its limit. Check it with the provider.',
      tooBig: 'That note is too large. Keep notes under 5 minutes.',
      tooMany: 'Too many voice notes this hour. Try again later.',
      failed: 'Couldn\'t turn the note into text. Try again.',
      expired: 'The note took too long to arrive. Record it again.',
      macOld: (since: string): string => `Voice notes need IDX ${since} on your Mac. Update IDX on the Mac.`,
    },
    /** Mac: Settings ▸ Phone ▸ Voice notes. */
    settings: {
      title: 'Voice notes',
      intro: 'Turn a voice note recorded on your phone into text. The audio is deleted as soon as the text is ready; nothing is kept.',
      engine: 'Turn speech into text with',
      engineHint: 'Automatic uses AssemblyAI when a key is saved, else whisper.cpp on this Mac.',
      engines: { auto: 'Automatic', assemblyai: 'AssemblyAI', local: 'This Mac (whisper.cpp)' } as Readonly<Record<'auto' | 'assemblyai' | 'local', string>>,
      key: 'Speech key',
      keyHint: 'Used to write down voice notes and dictation on the Mac. The provider (AssemblyAI) bills per minute. Without it the iPhone writes notes down itself. Kept in this Mac\'s secret store, never sent to the phone.',
      keyPlaceholder: 'Paste the key',
      keySaved: (hint: string): string => `Saved (${hint})`,
      save: 'Save',
      remove: 'Remove key',
      test: 'Test',
      testing: 'Testing…',
      testOk: (text: string, secs: string): string => `Heard: "${text}" (${secs} s)`,
      testNoKey: 'No speech key is saved. Paste one above, save it, then test.',
      testNoClip: 'Could not make a short test recording on this Mac.',
      model: 'whisper.cpp model',
      modelHint: 'A ggml-*.bin file on this Mac. Empty: look in the usual folders.',
      modelUsing: (file: string): string => `Using ${file}. Empty: look in the usual folders.`,
      ready: (engine: string): string => `Ready: ${engine}`,
      notReady: 'Voice is off. It turns on when a speech key is added.',
      labOff: 'Off. Turn on Settings ▸ Data and about ▸ Labs ▸ Voice notes from the phone.',
      badKey: 'That does not look like a speech key.',
      badModel: 'Pick a ggml-*.bin model file.',
    },
  },
} as const;

export type VoiceEngine = (typeof VOICE_NOTES.engines)[number];
export type VoiceMime = (typeof VOICE_NOTES.mimes)[number];

/** `m:ss` for the recorder's clock. */
export function voiceClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** How many pieces a note of `bytes` is sent in. */
export const voiceParts = (bytes: number): number => Math.max(1, Math.ceil(bytes / VOICE_NOTES.chunkBytes));

/** The base mime type a recorder reported (`audio/mp4;codecs=mp4a.40.2` → `audio/mp4`), or null when the Mac would refuse it. */
export function voiceMime(raw: string | null | undefined): VoiceMime | null {
  const base = (raw ?? '').split(';')[0]!.trim().toLowerCase();
  return (VOICE_NOTES.mimes as readonly string[]).includes(base) ? (base as VoiceMime) : null;
}

/**
 * Text from a note goes into the message box: appended after what is already typed (one space, or a new line when the box ends
 * with one), never replacing it.
 */
export function joinVoiceText(current: string, said: string): string {
  const t = said.trim();
  if (!t) return current;
  if (!current.trim()) return t;
  return /\n\s*$/.test(current) ? `${current}${t}` : `${current.trimEnd()} ${t}`;
}

/** Recorder states shared by the iPhone app and the phone web app (the composer's mic lane). */
export type VoicePhase = 'idle' | 'recording' | 'working' | 'error';

/**
 * IDX-1268: dictation in the desktop message box. The same Mac service as phone voice notes (`voice.status` / `voice.transcribe`,
 * the same engines, limits and Labs switch); only the recorder and the words differ. The renderer records with the browser's
 * recorder, turns it into 16 kHz mono WAV itself (afconvert reads WAV on every Mac, so no extra tool is needed) and sends it in
 * `VOICE_NOTES.chunkBytes` pieces. The text lands at the caret (replacing a selection), never sent on its own.
 */
export const DICTATION = {
  /** The shortcut id in SHORTCUTS (config.ts). */
  shortcutId: 'composer.dictate',
  /** WAV the renderer writes: whisper.cpp's own input, so the Mac converts nothing. 5 min = 9.6 MB, under `VOICE_NOTES.maxBytes`. */
  sampleRate: 16_000,
  mime: 'audio/wav' as VoiceMime,
  /** The clock shows how much is left from here on. */
  warnAtMs: 270_000,
  /** How often the level meter and the clock update. */
  tickMs: 100,
  /** Bars in the level meter. */
  bars: 5,
  /** The "added" note stays this long, then the mic goes back to idle. */
  doneMs: 2_500,
  /** Samples the level meter reads per look (an AnalyserNode size: a power of two). */
  meterWindow: 1024,
  /** The recorder hands over a piece of audio this often (so a stop loses at most this much). */
  sliceMs: 1000,
  /** A silent bar still shows as a short stub. */
  meterFloor: 0.15,
  /** The meter reads the square root of loudness times this, so normal speech fills most of a bar. */
  meterGain: 1.6,
  /** The engine the mic's tooltip names is read again after this long. */
  statusFreshMs: 30_000,
  /** Random bytes in a dictation's note id (hex: twice as many characters). */
  noteIdBytes: 12,
  /** Bytes turned into one base64 string at a time (keeps the argument list of String.fromCharCode small). */
  base64Slice: 0x8000,
  copy: {
    label: 'Dictate',
    /** Tooltip: what it does, then where the speech is turned into text. */
    tooltip: (keys: string, where: string): string => `Dictate (${keys}) · ${where}`,
    whereLocal: 'Turned into text on this Mac',
    whereCloud: 'Sent to AssemblyAI to turn into text',
    whereUnknown: 'Turned into text by your Mac',
    notReady: 'Not set up yet',
    recording: 'Recording',
    stop: 'Stop and add the text',
    stopHint: (keys: string): string => `Stop and add the text (↵ or ${keys})`,
    cancel: 'Cancel dictation',
    cancelHint: 'Cancel dictation (Esc)',
    left: (clock: string): string => `${clock} left`,
    level: 'Microphone level',
    working: 'Turning your voice into text…',
    cancelWorking: 'Stop turning it into text',
    added: 'Added. Check it, then send.',
    stoppedAtLimit: 'Stopped at 5 minutes, the longest one dictation can be. Added what was said.',
    announceStart: 'Recording. Press Enter to stop, Escape to cancel.',
    announceCancel: 'Dictation cancelled.',
    openSettings: 'Open Settings',
    openPrivacy: 'Open Privacy',
    tryAgain: 'Try again',
    dismiss: 'Dismiss',
    errors: {
      micDenied: (app: string): string => `The microphone is off for ${app}. Turn it on in System Settings ▸ Privacy & Security ▸ Microphone, then reopen ${app}.`,
      micMissing: 'No microphone found. Connect one, then try again.',
      micBusy: 'The microphone is in use by another app. Close it, then try again.',
      off: 'Dictation is off. Turn on Settings ▸ Data and about ▸ Labs ▸ Voice notes from the phone.',
      noEngine: 'This Mac cannot turn speech into text yet. Set it up in Settings ▸ Chats ▸ Dictation.',
      locked: 'Your saved keys are locked. Try again in a moment.',
      keyRefused: 'The speech provider refused the saved key. Check it in Settings ▸ Chats ▸ Dictation.',
      noCredit: 'The speech provider says the account is out of credit or over its limit.',
      noSpeech: 'No speech heard. Try again a little closer to the microphone.',
      tooMany: 'Too many dictations this hour. Try again later.',
      unreachable: 'Lost the connection to the background service. Try again.',
      failed: 'Could not turn that into text. Try again.',
    },
    /** The same errors in the few words that fit beside the mic (the full sentence is in the tooltip and is read aloud). */
    brief: {
      micDenied: (app: string): string => `Microphone is off. Allow it, then reopen ${app}.`,
      micMissing: 'No microphone found.',
      micBusy: 'Another app is using the microphone.',
      off: 'Dictation is off in Labs.',
      noEngine: 'Speech to text is not set up yet.',
      locked: 'Saved keys are locked. Try again soon.',
      keyRefused: 'The speech provider refused the key.',
      noCredit: 'Speech provider is out of credit.',
      noSpeech: 'No speech heard.',
      tooMany: 'Too many dictations this hour.',
      unreachable: 'Lost the connection. Try again.',
      failed: 'Could not turn that into text.',
    },
    /** Settings ▸ Chats ▸ Dictation: the same card as Settings ▸ Phone ▸ Voice notes (one engine for both). */
    settings: {
      name: 'Dictation',
      title: 'Dictation and voice notes',
      intro: 'Speak into the message box on this Mac, or record a voice note on the phone. Both use the engine chosen here. The audio is deleted as soon as the text is ready.',
    },
    /** Settings search words for the voice card (never shown). */
    searchWords: 'dictation dictate voice microphone mic speech to text transcribe whisper assemblyai',
  },
} as const;

export type DictationReason = keyof typeof DICTATION.copy.errors;

/**
 * Puts dictated text into a box at the selection: a selection is replaced, a caret inserts. A space is added between the text
 * and a word on either side, never doubled. Returns the new text and where the caret goes (just after the inserted text).
 */
export function insertDictation(current: string, start: number, end: number, said: string): { text: string; caret: number } {
  const t = said.trim();
  const a = Math.max(0, Math.min(start, current.length));
  const b = Math.max(a, Math.min(end, current.length));
  if (!t) return { text: current, caret: b };
  const before = current.slice(0, a);
  const after = current.slice(b);
  const lead = before === '' || /\s$/.test(before) ? '' : ' ';
  const trail = after === '' || /^[\s.,;:!?)\]}]/.test(after) ? '' : ' ';
  const piece = `${lead}${t}${trail}`;
  return { text: `${before}${piece}${after}`, caret: before.length + lead.length + t.length };
}

/** WAV layout: a 44-byte header, then 16-bit samples. */
const WAV = { header: 44, riffRest: 36, fmtSize: 16, pcm: 1, bits: 16, bytesPerSample: 2, max: 0x7fff, min: 0x8000 } as const;

/** PCM samples (−1…1) as a 16-bit mono WAV file (what whisper.cpp reads, and what the dictation recorder sends). */
export function encodeWav(samples: Float32Array, rate: number): Uint8Array {
  const n = samples.length * WAV.bytesPerSample;
  const out = new Uint8Array(WAV.header + n);
  const v = new DataView(out.buffer);
  let at = 0;
  const ascii = (s: string) => { for (let i = 0; i < s.length; i += 1) v.setUint8(at + i, s.charCodeAt(i)); at += s.length; };
  const u32 = (x: number) => { v.setUint32(at, x, true); at += 4; };
  const u16 = (x: number) => { v.setUint16(at, x, true); at += 2; };
  ascii('RIFF'); u32(WAV.riffRest + n); ascii('WAVE');
  ascii('fmt '); u32(WAV.fmtSize); u16(WAV.pcm); u16(1); u32(rate); u32(rate * WAV.bytesPerSample); u16(WAV.bytesPerSample); u16(WAV.bits);
  ascii('data'); u32(n);
  for (let i = 0; i < samples.length; i += 1) {
    const x = Math.max(-1, Math.min(1, samples[i]!));
    v.setInt16(at, x < 0 ? x * WAV.min : x * WAV.max, true);
    at += 2;
  }
  return out;
}

/** A dictation's note id (not a secret: it only ties the pieces of one recording together). */
export function dictationNoteId(random: (n: number) => Uint8Array): string {
  return `d${Array.from(random(DICTATION.noteIdBytes), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}
