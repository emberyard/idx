// ticket 1919: a local test run takes a few workers, not every core: several run on one Mac at once. CI uses the runner's own default.
// VITEST_MAX_WORKERS still overrides it (Vitest reads it over the config).
export const WORKERS = process.env.CI ? {} : { maxWorkers: 4 };
