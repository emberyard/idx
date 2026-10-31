import { CONTEXT_CHANGES, CONTEXT_MAP } from './config.js';
import type { ContextDiff, ContextSnapshot, ContextSnapshotSlice } from './schemas/context-changes.js';

/**
 * Ticket 757 slice 1. `diffContextSnapshots` is the pure diff slice 2 and slice 3 import.
 * `contextChangePhrases` turns that diff into the popover and Details lines. Words live in `CONTEXT_CHANGES`.
 */

const names = (s: ContextSnapshotSlice | undefined): string[] => s?.items ?? [];

function setDiff(before: readonly string[], after: readonly string[]): { added: string[]; removed: string[] } {
  const b = new Set(before);
  const a = new Set(after);
  return { added: after.filter((x) => !b.has(x)), removed: before.filter((x) => !a.has(x)) };
}

/** Signed token count for a Since column: +6.1k, −2k, +40. */
export function formatTokenDelta(n: number): string {
  const sign = n > 0 ? '+' : n < 0 ? '−' : '';
  const a = Math.abs(n);
  if (a < 1000) return `${sign}${a}`;
  const k = a / 1000;
  const body = k >= 10 || Number.isInteger(k) ? String(Math.round(k)) : String(Math.round(k * 10) / 10);
  return `${sign}${body}k`;
}

function notReportedOf(s: ContextSnapshot): ContextDiff['notReported'] {
  const out: ContextDiff['notReported'] = [];
  if (s.usedTokens === null) out.push('tokens');
  if (s.slices === null) out.push('slices');
  if (s.files === null) out.push('files');
  if (s.memoryIds === null) out.push('memory');
  return out;
}

/**
 * Diff `current` against the previous snapshot. A null previous is the first reading:
 * every named thing counts as added, and numeric deltas stay null.
 */
export function diffContextSnapshots(previous: ContextSnapshot | null, current: ContextSnapshot): ContextDiff {
  const prevSlices = new Map((previous?.slices ?? []).map((s) => [s.key, s]));
  const curSlices = current.slices ?? [];
  const keys = [...new Set([...(previous?.slices ?? []).map((s) => s.key), ...curSlices.map((s) => s.key)])];
  const slices = keys.map((key) => {
    const before = prevSlices.get(key);
    const after = curSlices.find((s) => s.key === key);
    const { added, removed } = setDiff(names(before), names(after));
    const afterTokens = after?.tokens ?? 0;
    const delta = previous && current.slices && previous.slices && before && after ? after.tokens - before.tokens : null;
    return { key, before: before ? before.tokens : null, after: afterTokens, delta, added, removed };
  }).filter((s) => s.after > 0 || s.before !== null);
  const prevFiles = new Map((previous?.files ?? []).map((f) => [f.path, f.mtimeMs]));
  const curFiles = current.files ?? [];
  const filesAdded: string[] = [];
  const filesEdited: string[] = [];
  for (const f of curFiles) {
    if (!previous || previous.files === null) { filesAdded.push(f.path); continue; }
    if (!prevFiles.has(f.path)) filesAdded.push(f.path);
    else if (prevFiles.get(f.path) !== f.mtimeMs) filesEdited.push(f.path);
  }
  const curPaths = new Set(curFiles.map((f) => f.path));
  const filesRemoved = previous?.files ? previous.files.filter((f) => !curPaths.has(f.path)).map((f) => f.path) : [];
  const mem = setDiff(previous?.memoryIds ?? [], current.memoryIds ?? []);
  const tokenDelta = previous && previous.usedTokens !== null && current.usedTokens !== null ? current.usedTokens - previous.usedTokens : null;
  const summaryChanged = previous !== null && (previous.compactionSummary ?? null) !== (current.compactionSummary ?? null) && current.compactionSummary !== null;
  return {
    hasPrevious: previous !== null,
    tokenDelta,
    slices,
    filesEdited,
    filesAdded: previous ? filesAdded : [],
    filesRemoved,
    memoryAdded: previous && previous.memoryIds !== null && current.memoryIds !== null ? mem.added : [],
    memoryRemoved: previous && previous.memoryIds !== null && current.memoryIds !== null ? mem.removed : [],
    notReported: notReportedOf(current),
    compacted: current.reason === 'compaction' || summaryChanged,
  };
}

const baseName = (p: string): string => p.replace(/\/+$/, '').split('/').pop() || p;

const sliceLabel = (key: string): string => {
  const labels = CONTEXT_MAP.labels as Readonly<Record<string, string>>;
  return labels[key] ?? key;
};

export interface ContextChangeRow { key: string; label: string; now: string; since: string }
export interface ContextChangePhrases { rows: ContextChangeRow[]; details: string[]; note: string | null }

/** Popover rows and Details lines. `cliName` is the CLI's own name, used in "Not reported by …". */
export function contextChangePhrases(current: ContextSnapshot, diff: ContextDiff | null, cliName: string): ContextChangePhrases {
  const missing = CONTEXT_CHANGES.notReported(cliName);
  const note = current.slices === null ? missing : null;
  if (!diff || !diff.hasPrevious || current.slices === null) {
    const since = current.slices === null ? missing : CONTEXT_CHANGES.noEarlier;
    const details = [since];
    const rows = (current.slices ?? []).map((s) => ({ key: s.key, label: sliceLabel(s.key), now: formatTokenDelta(s.tokens).replace(/^\+/, ''), since }));
    return { rows, details, note };
  }
  const rows: ContextChangeRow[] = diff.slices.filter((s) => s.after > 0).map((s) => {
    let since: string = CONTEXT_CHANGES.same;
    if (s.key === 'rules' && diff.filesEdited.length > 0) since = CONTEXT_CHANGES.fileEditedShort(baseName(diff.filesEdited[0]!));
    else if (s.added.length > 0) since = CONTEXT_CHANGES.added(s.added.length);
    else if (s.delta !== null && s.delta !== 0) since = formatTokenDelta(s.delta);
    return { key: s.key, label: sliceLabel(s.key), now: formatTokenDelta(s.after).replace(/^\+/, ''), since };
  });
  const details: string[] = [];
  for (const p of diff.filesEdited) details.push(CONTEXT_CHANGES.fileEdited(baseName(p)));
  for (const s of diff.slices) {
    if (s.key !== 'skills') continue;
    for (const name of s.added) details.push(CONTEXT_CHANGES.skillAdded(name));
  }
  if (diff.memoryAdded.length > 0) details.push(CONTEXT_CHANGES.memoryLine(diff.memoryAdded.length));
  if (details.length === 0) details.push(diff.compacted ? CONTEXT_CHANGES.compacted : CONTEXT_CHANGES.nothing);
  return { rows, details, note };
}
