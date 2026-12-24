/** ticket 1860: the words that say which exact model an alias answered as, and when that changed. No model id or version is written here. */
export const MODEL_ALIAS = {
  copy: {
    /** Quiet text beside a name: "Opus · 5.6". */
    beside: (version: string): string => `· ${version}`,
    /** The one line when an alias moved on: "Opus is now 5.6 (was 5.5)". */
    moved: (name: string, now: string, was: string): string => `${name} is now ${now} (was ${was})`,
  },
} as const;
