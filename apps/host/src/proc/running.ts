import { totalmem } from 'node:os';
import { UNITS } from '@idx/protocol/config';
import { children, type TrackedChild } from '@idx/protocol/proc';
import type { RunningProcess, RunningProcesses } from '@idx/protocol/schemas';
import type { ChatLifecycleSettings } from '../sessions/chat-lifecycle.js';
import { readPs, type PsRow } from './child-registry.js';
import { floorFor } from './resource-budget.js';

/** What Running now needs from the chats (session-service + project names). */
export interface RunningDeps {
  chat(sessionId: string): { title: string; projectName?: string | undefined } | undefined;
  live(): ReadonlyArray<{ id: string; idleMs: number; busy?: string | undefined }>;
  /** IDX-1567: the CLI version the chat's process started with (undefined = not known). */
  startedVersion?(sessionId: string): string | undefined;
  idleStopMs(): number;
  maxLive(): number;
  /** IDX-164: where the two come from (the resource budget); absent in tests that do not model it. */
  view?: ChatLifecycleSettings['view'];
  ps?: () => Promise<PsRow[]>;
  list?: () => TrackedChild[];
}

const KB = UNITS.kb;

/**
 * IDX-157 Settings ▸ Diagnostics ▸ Running now: every process group IDX started, its memory (the whole group: a CLI
 * plus its children) and, for chats, idle time and what keeps it busy. Terminal shells are summed in one line.
 */
export async function runningProcesses(d: RunningDeps): Promise<RunningProcesses> {
  const rows = await (d.ps ?? readPs)();
  const byGroup = new Map<number, { rss: number; n: number }>();
  for (const r of rows) {
    const g = byGroup.get(r.pgid) ?? { rss: 0, n: 0 };
    g.rss += r.rssKb * KB;
    g.n += 1;
    byGroup.set(r.pgid, g);
  }
  const live = new Map(d.live().map((c) => [c.id, c]));
  const processes: RunningProcess[] = [];
  let terminals = { count: 0, rssBytes: 0 };
  for (const c of (d.list ?? (() => children.list()))()) {
    const g = byGroup.get(c.pid);
    if (!g) continue; // exited between the list and ps
    if (c.kind === 'pty') { terminals = { count: terminals.count + 1, rssBytes: terminals.rssBytes + g.rss }; continue; }
    const chat = c.sessionId ? d.chat(c.sessionId) : undefined;
    const state = c.sessionId ? live.get(c.sessionId) : undefined;
    processes.push({
      pid: c.pid, kind: c.kind, rssBytes: g.rss, processCount: g.n, startedAt: c.startedAt,
      ...(c.sessionId ? { sessionId: c.sessionId } : {}),
      ...(chat ? { title: chat.title, ...(chat.projectName ? { projectName: chat.projectName } : {}) } : {}),
      ...(c.sessionId && d.startedVersion?.(c.sessionId) ? { startedVersion: d.startedVersion(c.sessionId)! } : {}),
      ...(state ? { idleMs: state.idleMs, ...(state.busy ? { busy: state.busy } : {}) } : {}),
    });
  }
  processes.sort((a, b) => (a.idleMs ?? 0) - (b.idleMs ?? 0));
  return {
    processes, terminals,
    totalRssBytes: processes.reduce((n, p) => n + p.rssBytes, 0) + terminals.rssBytes,
    idleStopMinutes: d.idleStopMs() / UNITS.minuteMs,
    maxLive: d.maxLive() || floorFor(totalmem()), // IDX-1445: the floor this Mac's RAM gets (2 on 8 GB)
    budget: d.view?.() ?? { automatic: false, pressure: 'normal', totalBytes: 0, availableBytes: 0, perChatBytes: 0, maxBytes: 0 },
  };
}
