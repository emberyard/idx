import { pathToFileURL } from 'node:url';

// IDX-545: turn a GitHub Actions jobs payload into a step timing table.
// The dry run of the Release workflow prints this. Nothing here calls the network.

/** @param {string | null | undefined} value */
function millis(value) {
  if (!value) return null;
  const n = Date.parse(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * @param {{ jobs?: { name?: string, steps?: { name?: string, conclusion?: string | null, started_at?: string | null, completed_at?: string | null }[] }[] }} payload
 * @returns {{ job: string, step: string, conclusion: string, seconds: number | null }[]}
 */
export function stepDurations(payload) {
  const jobs = Array.isArray(payload?.jobs) ? payload.jobs : [];
  const rows = [];
  for (const job of jobs) {
    for (const step of job.steps ?? []) {
      const start = millis(step.started_at);
      const end = millis(step.completed_at);
      rows.push({
        job: job.name ?? '',
        step: step.name ?? '',
        conclusion: step.conclusion ?? '',
        seconds: start !== null && end !== null && end >= start ? Math.round((end - start) / 1000) : null,
      });
    }
  }
  return rows;
}

/** One line per step: name, whole seconds, conclusion. */
export function formatStepTimings(payload) {
  const lines = ['step\tseconds\tconclusion'];
  for (const row of stepDurations(payload)) {
    lines.push(`${row.step}\t${row.seconds ?? ''}\t${row.conclusion}`);
  }
  return lines.join('\n');
}

// Run as a script only when this file is the entry point (not when a test imports it).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { readFileSync } = await import('node:fs');
  const file = process.argv[2];
  if (!file) {
    console.error('usage: node scripts/release/step-timings.mjs <jobs.json>');
    process.exit(1);
  }
  console.log(formatStepTimings(JSON.parse(readFileSync(file, 'utf8'))));
}
