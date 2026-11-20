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
  /** Settings ▸ Labs switch: it starts a process (whisper.cpp) and talks to a new host (AssemblyAI). Ships On; Off stops both at once. */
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
    http: { ok: 200, unauthorized: 401, forbidden: 403 },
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
    onPhone: 'On this iPhone',
    onMac: 'On your Mac',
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
      off: 'Voice notes are off on your Mac. Turn on Settings ▸ Labs ▸ Voice notes from the phone.',
      noEngine: 'Your Mac cannot turn speech into text yet. On the Mac, add an AssemblyAI key in Settings ▸ Phone ▸ Voice notes.',
      locked: 'Your Mac\'s saved keys are locked. Open IDX on the Mac, then try again.',
      keyRefused: 'AssemblyAI refused the key saved on your Mac. Check it in Settings ▸ Phone ▸ Voice notes.',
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
      key: 'AssemblyAI key',
      keyHint: 'Kept in this Mac\'s secret store. Never sent to the phone.',
      keyPlaceholder: 'Paste the key',
      keySaved: (hint: string): string => `Saved (${hint})`,
      save: 'Save',
      remove: 'Remove key',
      model: 'whisper.cpp model',
      modelHint: 'A ggml-*.bin file on this Mac. Empty: look in the usual folders.',
      modelUsing: (file: string): string => `Using ${file}. Empty: look in the usual folders.`,
      ready: (engine: string): string => `Ready: ${engine}`,
      notReady: 'Not set up yet.',
      labOff: 'Off. Turn on Settings ▸ Labs ▸ Voice notes from the phone.',
      badKey: 'That does not look like an AssemblyAI key.',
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
