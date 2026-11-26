// IDX-291: the fixtures table for scripts/live/acctkinds.mjs: one row per way an account signs in, and the failures each one can have.
// Every row says how to create the account (fake values only, never a real key), what Diagnose must report when it is healthy, and which
// failures apply. A failure's `make(ctx)` breaks the scratch fixture on disk; `expect` is the finding id Diagnose must raise (and the ONLY one);
// `repair` is the Repair id it must offer (or null for none). Diagnose itself must never write: the harness checks the folder is unchanged.
//
//   class         what `ACCOUNT_DIAGNOSE.classOf` says about the kind
//   healthy       what a good account reports
//   failures      folderMissing | brokenLink | retentionShort | cliMissing | signedOut | timedOut | statusBroken | keyMissing
export const FAKE_KEY = 'sk-ant-NOT-REAL-LIVE-FIXTURE-KEY';

export const KINDS = [
  {
    id: 'subscription',
    kind: 'claude-subscription',
    label: 'Kind subscription',
    config: {},
    sharing: 'share',
    class: 'subscription',
    healthy: { identity: /Claude Max · kinds@example\.com/, links: ['claudeMd', 'skills'], noFindings: true },
    failures: ['folderMissing', 'brokenLink', 'retentionShort', 'cliMissing', 'signedOut', 'timedOut', 'statusBroken'],
  },
  {
    id: 'api-key',
    kind: 'claude-api-key',
    label: 'Kind api key',
    config: { apiKey: FAKE_KEY },
    class: 'api-key',
    healthy: { credentialPresent: true, noFindings: true },
    failures: ['cliMissing'],
  },
  {
    id: 'cloud',
    kind: 'claude-bedrock',
    label: 'Kind cloud',
    config: { awsProfile: 'kinds-work', model: 'us.anthropic.fake-model', haikuModel: 'us.anthropic.fake-haiku' },
    class: 'cloud',
    healthy: { identity: /Bedrock/, noFindings: true },
    failures: ['cliMissing'],
  },
  {
    id: 'none',
    kind: 'grok-default', // built in: the account id is "grok"; signed in outside the app (a saved login file the host only stats)
    existing: 'grok',
    class: 'none',
    healthy: { noFindings: true },
    failures: ['signedOut', 'cliMissing'],
  },
];

/** The finding id Diagnose must raise for each failure, and the Repair it may offer. */
export const FAILURES = {
  folderMissing: { expect: 'folder-missing', repair: 'make-folder' },
  brokenLink: { expect: 'link-broken:claudeMd', repair: 'relink:claudeMd' },
  // IDX-1508: the account's own settings keep chats fewer days than your setup (the shared chat store is swept by it).
  retentionShort: { expect: 'retention-short', repair: 'retention' },
  cliMissing: { expect: 'cli-missing', repair: null },
  signedOut: { expect: 'signed-out', repair: null },
  timedOut: { expect: 'timed-out', repair: null },
  statusBroken: { expect: 'status-error', repair: null },
};
