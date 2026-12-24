/**
 * IDX-1838: the engine (the host process) keeps running while the app relaunches or is replaced by a newer build. Design: docs/design/engine-stays.md.
 * Labs switch `engine.stays` (the row is in LABS.features, config.ts). Off: a quit or an update stops the engine, as before.
 */
export const ENGINE_STAYS = {
  labId: 'engine.stays',
  /** In the data folder. The switch as the app last saw it ('1' = on): the app needs it before the engine (which holds the switch) is running. */
  switchFile: 'engine-stays',
  /** In the data folder: one copy of the app per build, which the engine runs from, so replacing the app never changes the files under it. */
  copiesDir: 'engine',
  /** Hex characters of the build's signature hash in a copy's folder name. */
  idChars: 16,
  copyTimeoutMs: 60_000,
  verifyTimeoutMs: 60_000,
  /** Old copies are looked for this long after the engine is up. */
  pruneDelayMs: 60_000,
  /** Set by the app for an engine it may leave running. */
  env: {
    stays: 'IDX_ENGINE_STAYS',
    /** The copy the engine runs from and the installed app it was copied from: a command line shown to the person names the installed app. */
    copy: 'IDX_ENGINE_COPY',
    bundle: 'IDX_ENGINE_BUNDLE',
  },
  /** With no app connected and no work left, an engine that may stay waits this long before it ends (the app is being replaced). */
  graceMs: 90_000,
  /** An engine of an older build is replaced by this build's own once nothing runs and no window has been in front for `quietMs`. */
  replace: { quietMs: 5 * 60_000, checkMs: 60_000 },
  /** How long after the update script says "installing <sha>" the quit it asks for leaves the engine running. */
  applyMarkerMs: 90_000,
  copy: {
    quitKeep: 'Quit, Keep Chats Working',
    quitKeepDetail: 'Or keep them working: only the windows close. They are listed again when you reopen the app, and what they run on ends by itself after the last one finishes.',
  },
} as const;
