// IDX-1189: one place for the live-suite rescue rules.
// Evidence (release v0.1.83 pre-tag, same commit, three runs): 129 suites, 3 slots, host load 6 to 11.
// Each run failed a different suite on a harness timeout (attach, browsererrors, closemany /
// "Runtime.evaluate: Object reference chain is too long"). Each of those suites passed when rerun alone.
// So a parallel failure is rerun alone and must pass twice in a row. A fourth failure is the run, not a flake.
// IDX_LIVE_RETRY=0 turns this off. No flag can raise the cap or the pass count.

export const LIVE_RETRY = {
  alonePasses: 2,
  cap: 3,
};

export function retryEnabled(env) {
  return String(env?.IDX_LIVE_RETRY ?? '') !== '0';
}

/** The first line that records a failure, with a leading `[suite]` tag removed. */
export function firstFailingLine(text) {
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw.replace(/^\[[^\]]*\]\s*/, '').trim();
    if (/\bFAIL\b/.test(line)) return line.slice(0, 300);
  }
  return '';
}

/**
 * Decide which parallel failures are rescued.
 * `failed` is `{ suite, line }[]` from the parallel pass.
 * `alone` maps a suite to its solo attempts in order, `{ ok }[]`.
 * A suite is rescued only when the first `LIVE_RETRY.alonePasses` attempts all pass.
 * One failure in that row leaves it red. Over the cap, or when retry is disabled, nothing is retried.
 */
export function judgeLiveRetries({ failed, enabled, alone }) {
  const rows = failed ?? [];
  if (!enabled) return { retried: [], failed: rows.map((f) => f.suite), skipped: rows.length ? 'disabled' : null };
  if (rows.length > LIVE_RETRY.cap) return { retried: [], failed: rows.map((f) => f.suite), skipped: 'cap' };
  const retried = [];
  const still = [];
  for (const f of rows) {
    const attempts = (alone && alone[f.suite]) || [];
    let row = true;
    for (let i = 0; i < LIVE_RETRY.alonePasses; i++) {
      if (!attempts[i]?.ok) { row = false; break; }
    }
    if (row) retried.push({ suite: f.suite, line: f.line || 'failed', alone: `${LIVE_RETRY.alonePasses}/${LIVE_RETRY.alonePasses}` });
    else still.push(f.suite);
  }
  return { retried, failed: still, skipped: null };
}

export function retrySummaryLines(retried) {
  const lines = (retried ?? []).map((r) => `RETRIED live:${r.suite} (failed in parallel: ${r.line}; passed alone ${r.alone})`);
  lines.push(`retried: ${retried?.length ?? 0}`);
  return lines;
}

/** Commit-status phrase. Empty when nothing was rescued. `ok` counts every suite that ended green, including rescued ones. */
export function retryStatusPhrase({ ok, retried }) {
  const n = retried?.length ?? 0;
  if (!n) return '';
  return `${ok} ok, ${n} retried: ${retried.map((r) => r.suite).join(', ')}`;
}

export function retryRecordPath(logPath) {
  const p = String(logPath ?? '').trim();
  return p ? `${p}.retried.json` : '';
}

export function retryRecord(retried) {
  return { retried: (retried ?? []).map((r) => ({ suite: r.suite, parallelFailure: r.line, alone: r.alone })) };
}
