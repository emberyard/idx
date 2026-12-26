import { USAGE_READERS } from '@idx/protocol/config';
import { redact, runIn } from './run.js';
import type { CliRun, UsageReadResult, UsageReading, UsageWindow } from './types.js';

/**
 * Official Antigravity check (agy 1.4.12): `agy -p "/usage" --output-format json`.
 * `command.data.groups[].buckets[]` carries `remaining_fraction` (0–1) and `reset_time`.
 * Fixture: fixtures/agy-1.4.12-usage.json (account fields stripped; this capture had none).
 */
export function agyVersionOk(stdout: string): boolean {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(stdout);
  if (!m) return false;
  const got = m.slice(1, 4).map((n) => Number(n));
  const min = USAGE_READERS.agy.minVersion.split('.').map((n) => Number(n));
  for (let i = 0; i < 3; i++) {
    if ((got[i] ?? 0) > (min[i] ?? 0)) return true;
    if ((got[i] ?? 0) < (min[i] ?? 0)) return false;
  }
  return true;
}

/** `home`: an added account's own HOME, where its sign-in is. Absent = the default sign-in. */
export async function read(opts?: { run?: CliRun; now?: number; bin?: string; home?: string }): Promise<UsageReadResult> {
  const run = opts?.run ?? runIn(opts?.home);
  const bin = opts?.bin ?? USAGE_READERS.agy.bin;
  let version;
  try {
    version = await run(bin, USAGE_READERS.agy.versionArgs, USAGE_READERS.timeoutMs);
  } catch (e) {
    return { error: `Antigravity usage could not be checked. ${redact(e instanceof Error ? e.message : 'unknown error')}` };
  }
  if (version.error === 'own-home') return { error: USAGE_READERS.agy.ownHome };
  if (version.error === 'not-found') return { error: 'Antigravity CLI was not found.' };
  if (version.timedOut) return { error: 'Antigravity did not answer within 10 seconds.' };
  if (version.code !== 0 || !agyVersionOk(version.stdout)) return { error: USAGE_READERS.agy.tooOld };
  let result;
  try {
    result = await run(bin, USAGE_READERS.agy.args, USAGE_READERS.timeoutMs);
  } catch (e) {
    return { error: `Antigravity usage could not be checked. ${redact(e instanceof Error ? e.message : 'unknown error')}` };
  }
  if (result.error === 'not-found') return { error: 'Antigravity CLI was not found.' };
  if (result.timedOut) return { error: 'Antigravity did not answer within 10 seconds.' };
  if (result.code !== 0) {
    const why = redact(result.stderr || result.stdout);
    return { error: why ? `Antigravity usage failed. ${why}` : 'Antigravity usage failed.' };
  }
  return parseAgyUsage(result.stdout, opts?.now ?? Date.now());
}

export function parseAgyUsage(stdout: string, measuredAt: number): UsageReadResult {
  let raw: unknown;
  try { raw = JSON.parse(stdout); } catch { return { error: 'Antigravity usage output was not JSON.' }; }
  const reading = agyReading(raw, measuredAt);
  if (!reading) return { error: 'Antigravity usage output was not the expected shape.' };
  if (reading.windows.length === 0) return { error: 'Antigravity reported no usage windows.' };
  return [reading];
}

function agyReading(raw: unknown, measuredAt: number): UsageReading | null {
  if (!isObj(raw)) return null;
  const command = isObj(raw.command) ? raw.command : null;
  if (!command || command.name !== 'usage') return null;
  const data = isObj(command.data) ? command.data : null;
  const groups = data?.groups;
  if (!Array.isArray(groups)) return null;
  const windows: UsageWindow[] = [];
  for (const group of groups) {
    if (!isObj(group) || typeof group.name !== 'string' || !Array.isArray(group.buckets)) return null;
    for (const bucket of group.buckets) {
      const window = bucketWindow(group.name, bucket);
      if (!window) return null;
      windows.push(window);
    }
  }
  return { windows, source: USAGE_READERS.agy.source, measuredAt, quality: 'measured' };
}

function bucketWindow(groupName: string, bucket: unknown): UsageWindow | null {
  if (!isObj(bucket) || typeof bucket.window !== 'string') return null;
  if (typeof bucket.remaining_fraction !== 'number' || !Number.isFinite(bucket.remaining_fraction)) return null;
  if (bucket.remaining_fraction < 0 || bucket.remaining_fraction > 1) return null;
  if (typeof bucket.reset_time !== 'string') return null;
  const resetsAt = Date.parse(bucket.reset_time);
  if (!Number.isFinite(resetsAt)) return null;
  const weekly = bucket.window === 'weekly';
  const five = bucket.window === '5h';
  const label = weekly ? 'weekly' : five ? '5-hour' : bucket.window;
  const slug = groupName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const id = weekly ? `${slug}_weekly` : five ? `${slug}_5h` : slug;
  const usedPct = Math.round((1 - bucket.remaining_fraction) * 100 * USAGE_READERS.pctScale) / USAGE_READERS.pctScale;
  return { name: `${groupName} · ${label}`, id, usedPct, resetsAt };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
