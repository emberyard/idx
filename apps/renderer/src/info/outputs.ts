import { CHAT_LINKS } from '#config';
import { resolveMentioned, sentFiles } from '../chat/links';
import type { TimelineItem, ToolCall } from '../chat/timeline';
import { agentIdentity } from '../details/agentFacts';
import { editedPath } from '../details/itemKinds';
import type { OrchRow } from '../host/rpc';

/**
 * ticket 1600: every file this chat and its helpers reported, for the summary card and the Overview tab. Read from what the app already holds and nothing else:
 *  - the chat's own Write / Edit calls and the files it sent (`SendUserFile`),
 *  - the same calls inside each sub-agent's steps (a helper started by a reply), named by the helper,
 *  - the files a worker chat it leads reported as changed (`OrchResult.files`), named by its task.
 * A helper that wrote a file with a shell command (not an edit tool) reports no path anywhere, so that file is not listed: it needs the
 * host to record the paths a helper's shell steps wrote, which it does not.
 */
export type OutputKind = 'report' | 'picture' | 'changed';

export interface OutputRow {
  /** Absolute (or the worker's own folder + path). */
  path: string;
  kind: OutputKind;
  /** The helper's name, or null for the chat itself. */
  by: string | null;
  at: number | null;
  /** Sent with `SendUserFile`: it already stands in that reply's answer. */
  sent?: true;
}

const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;
const REPORT = /\.(html?|md|pdf|csv|txt)$/i;

export const kindOfFile = (path: string): OutputKind => (IMAGE.test(path) ? 'picture' : REPORT.test(path) ? 'report' : 'changed');

const callAt = (c: ToolCall): number | null => c.endedAt ?? c.startedAt ?? null;

function fromCall(call: ToolCall, root: string, by: string | null, out: OutputRow[]): void {
  const edited = editedPath(call);
  // A write that failed or was refused made nothing.
  if (edited && !call.isError) out.push({ path: edited, kind: kindOfFile(edited), by, at: callAt(call) });
  if (call.name === CHAT_LINKS.sendFileTool && call.output !== null && !call.isError) {
    for (const f of sentFiles(call.input)?.files ?? []) {
      const p = resolveMentioned(root, f);
      if (p) out.push({ path: p, kind: kindOfFile(p), by, at: callAt(call), sent: true });
    }
  }
}

/** Newest first; a file written again is one row (its latest time and author). Rows with no time keep thread order, newest at the top. */
export function chatOutputs(items: readonly TimelineItem[], root: string, workers: readonly OrchRow[] = []): OutputRow[] {
  const all: OutputRow[] = [];
  for (const it of items) {
    if (it.kind === 'work') { for (const e of it.entries) if (e.kind === 'tool') fromCall(e.call, root, null, all); }
    else if (it.kind === 'shell') fromCall(it.call, root, null, all);
    else if (it.kind === 'agent') {
      const { type, description } = agentIdentity(it);
      const by = description || type;
      for (const e of it.steps) if (e.kind === 'tool') fromCall(e.call, root, by, all);
    }
  }
  for (const w of workers) {
    const folder = w.result?.folder;
    for (const f of w.result?.files ?? []) {
      if (f.status === 'deleted') continue;
      const path = f.path.startsWith('/') ? f.path : folder ? `${folder.replace(/\/+$/, '')}/${f.path}` : f.path;
      all.push({ path, kind: kindOfFile(path), by: w.task, at: w.result?.finishedAt ?? null });
    }
  }
  const latest = new Map<string, { row: OutputRow; i: number }>();
  all.forEach((row, i) => { latest.set(row.path, { row: latest.get(row.path)?.row.sent ? { ...row, sent: true } : row, i }); });
  return [...latest.values()]
    .sort((a, b) => (b.row.at ?? -1) - (a.row.at ?? -1) || b.i - a.i)
    .map((x) => x.row);
}
