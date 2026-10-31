import { CHAT_LABELS } from '@idx/protocol/config';
import type { ChatLabels, Message } from '@idx/protocol/schemas';

/*
 * IDX-702 (C1): rule-based chat labels. Pure functions: no model, no network, no disk. The service feeds them what it already holds.
 */

const STOP = new Set(CHAT_LABELS.notTickets);

/** The first ticket key in `text` (upper case; with `loose` a lower-case key such as a branch's "idx-702" counts too), or undefined. */
export function ticketIn(text: string, loose = false): string | undefined {
  const re = new RegExp(CHAT_LABELS.ticketSource, loose ? 'gi' : 'g');
  for (const m of text.matchAll(re)) {
    const prefix = m[1]!.toUpperCase();
    if (STOP.has(prefix)) continue;
    return `${prefix}-${m[2]}`;
  }
  return undefined;
}

/** The title with a leading "KEY · " removed (what we added to an automatic title). */
export function stripTicketPrefix(title: string): string {
  const m = /^([A-Z][A-Z0-9]{1,9}-\d{1,6})\s·\s/.exec(title);
  return m ? title.slice(m[0].length) : title;
}

/** An automatic title with the ticket in front; unchanged when it already names the ticket. */
export function withTicketPrefix(title: string, ticket: string): string {
  if (!title || title.toUpperCase().includes(ticket)) return title;
  return `${ticket}${CHAT_LABELS.titleJoiner}${title}`;
}

const posix = (p: string): string => p.replace(/\\/g, '/');

/** Path of a changed file relative to the chat's folder (a file outside it keeps its own path, minus the leading slash). */
export function relativePath(file: string, root: string | readonly string[]): string {
  const f = posix(file);
  for (const raw of typeof root === 'string' ? [root] : root) {
    const r = posix(raw).replace(/\/+$/, '');
    if (r && f.startsWith(`${r}/`)) return f.slice(r.length + 1).replace(/^\/+/, '');
  }
  return f.replace(/^\/+/, '');
}

/** The area of one file: its top folder, or the folder under a container folder ("apps/host"). A file in the root has none. */
export function areaOf(rel: string): string | undefined {
  const parts = rel.split('/').filter(Boolean);
  if (parts.length < 2) return undefined;
  const top = parts[0]!;
  if (CHAT_LABELS.containerDirs.includes(top) && parts.length >= 3) return `${top}/${parts[1]}`;
  return top;
}

const PR_URL = /github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d{1,7})\b/g;
const PR_WORDS = /\b(?:PR|pull request)\s*#(\d{1,7})\b/gi;

/** The newest PR number mentioned in `texts` (oldest first): a pull-request URL or "PR #123". */
export function prIn(texts: readonly string[]): number | undefined {
  let found: number | undefined;
  for (const t of texts) {
    for (const re of [PR_URL, PR_WORDS]) {
      re.lastIndex = 0;
      for (const m of t.matchAll(re)) found = Number(m[1]);
    }
  }
  return found;
}

export interface LabelInput {
  title: string;
  kind: string;
  model?: string | undefined;
  /** The branch of the chat's folder, when git said one. */
  branch?: string | undefined;
  /** The chat's folder, and its resolved form when different (changed files are shown relative to it). */
  root: string | readonly string[];
  /** Oldest first. */
  messages: readonly Message[];
}

const textOf = (m: Message): string => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : p.type === 'tool_result' ? [p.output] : [])).join('\n');
const clip = (s: string): string => (s.length > CHAT_LABELS.textMax ? s.slice(0, CHAT_LABELS.textMax) : s);

/** The labels of one chat. Pure; an empty result is `{}`. */
export function deriveLabels(input: LabelInput): ChatLabels {
  const out: ChatLabels = {};
  const asks = input.messages.filter((m) => m.role === 'user' && !m.parentToolUseId).slice(0, CHAT_LABELS.firstAsks).map(textOf);
  // Ticket: the title, then the branch, then the first asks.
  const ticket = ticketIn(input.title) ?? (input.branch ? ticketIn(input.branch, true) : undefined) ?? asks.map((t) => ticketIn(t)).find((k) => k !== undefined);
  if (ticket) out.ticket = clip(ticket);
  if (input.branch) out.branch = clip(input.branch);
  if (input.kind && input.kind !== 'shell') out.cli = input.kind;
  if (input.model) out.model = clip(input.model);

  // Files: every turn's summary; a file touched in several turns counts once, its lines add up.
  const files = new Map<string, { add: number; del: number }>();
  for (const m of input.messages) {
    for (const p of m.parts) {
      if (p.type !== 'files_changed') continue;
      for (const f of p.files) {
        const rel = relativePath(f.path, input.root);
        const cur = files.get(rel) ?? { add: 0, del: 0 };
        files.set(rel, { add: cur.add + f.add, del: cur.del + f.del });
      }
    }
  }
  if (files.size > 0) {
    let add = 0; let del = 0;
    const byArea = new Map<string, number>();
    for (const [rel, n] of files) {
      add += n.add; del += n.del;
      const a = areaOf(rel);
      if (a) byArea.set(a, (byArea.get(a) ?? 0) + 1);
    }
    out.did = { files: files.size, add, del };
    const areas = [...byArea].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, CHAT_LABELS.areasMax).map(([a]) => clip(a));
    if (areas.length > 0) out.areas = areas;
  }
  const pr = prIn(input.messages.map(textOf));
  if (pr !== undefined) out.pr = pr;
  return out;
}

/** Same facts? (the stored value is only rewritten when something changed) */
export const sameLabels = (a: ChatLabels | undefined, b: ChatLabels): boolean => JSON.stringify(a ?? {}) === JSON.stringify(b);
