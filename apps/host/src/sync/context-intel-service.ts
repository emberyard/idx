import { statSync } from 'node:fs';
import { CONTEXT_INTEL } from '@idx/protocol/config';
import { SYNC_CHECK } from '@idx/protocol/config-sync-check';
import { DAY_MS } from '@idx/protocol/config';
import { joinContextLayers, layerTicket, type LayerFact } from '@idx/protocol/context-intel';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { ContextLayers, ContextRecord, ForkLinks } from '@idx/protocol/schemas';
import { gitLogArgs, parseGitLog } from '@idx/protocol/sync-check';
import { makeGitRunner, type RunGit } from '../projects/project-cards.js';

/**
 * Ticket 757 slice 3: Details ▸ Layers. Joins memory-record links, loaded memory files, local git subjects
 * and hand-off links. Git is `git log` only (the same arguments Sync check uses). No Confluence, no Jira, no fetch.
 */
export class ContextIntelService {
  private readonly run: RunGit;
  constructor(private readonly d: {
    now: () => number;
    allowed: (projectId: string) => boolean;
    memory: { read(p: { projectId: string }): ContextRecord };
    forks: (chatId: string) => ForkLinks;
    projectPath: (projectId: string) => string | undefined;
    /** Memory files the CLI loaded for this chat (paths only). Empty when the CLI is not running. */
    loadedMemory: (sessionId: string) => Promise<Array<{ name: string; path?: string | undefined }>>;
    runGit?: RunGit | undefined;
    /** File mtime in ms, or null when the path cannot be read. */
    statMtime?: (path: string) => number | null;
  }) {
    this.run = d.runGit ?? makeGitRunner({ timeoutMs: SYNC_CHECK.git.timeoutMs, concurrency: 1 });
  }

  async list(p: { projectId: string; chatId?: string | undefined }): Promise<ContextLayers> {
    if (!this.d.allowed(p.projectId)) throw new RpcError(RpcErrorCode.Conflict, CONTEXT_INTEL.copy.off);
    const facts: LayerFact[] = [];
    try {
      for (const e of this.d.memory.read({ projectId: p.projectId }).entries) {
        if (e.kind !== 'link') continue;
        facts.push({ source: 'memory', claim: e.text, at: e.source.ts, ticket: layerTicket(e.text), path: e.detail?.path ?? null });
      }
    } catch { /* the record is unreadable: the other layers still show */ }
    if (p.chatId) {
      try {
        const loaded = (await this.d.loadedMemory(p.chatId)).slice(0, CONTEXT_INTEL.maxFiles);
        const stat = this.d.statMtime ?? mtimeOf;
        for (const item of loaded) {
          const path = item.path ?? null;
          facts.push({ source: 'file', claim: path ?? item.name, at: path ? stat(path) : null, path, ticket: null });
        }
      } catch { /* a CLI that is not running reports nothing */ }
      try {
        const links = this.d.forks(p.chatId);
        const peers = [...(links.parent ? [links.parent] : []), ...links.children];
        for (const peer of peers) facts.push({ source: 'handoff', claim: peer.title, at: peer.at, ticket: layerTicket(peer.title), path: null });
      } catch { /* no fork table: skip */ }
    }
    const dir = this.d.projectPath(p.projectId);
    if (dir) {
      const since = this.d.now() - SYNC_CHECK.windowDays * DAY_MS;
      for (const ref of SYNC_CHECK.branchCandidates) {
        const out = await this.run(dir, gitLogArgs(ref, since));
        if (out === null) continue;
        for (const c of parseGitLog(out)) facts.push({ source: 'git', claim: c.subject, at: c.at, ticket: layerTicket(c.subject), path: c.files.length === 1 ? c.files[0]! : null });
        break;
      }
    }
    return {
      projectId: p.projectId,
      rows: joinContextLayers(facts, this.d.now()),
      confluence: 'not-connected',
      jira: CONTEXT_INTEL.copy.jira,
    };
  }
}

function mtimeOf(path: string): number | null {
  try { return Math.round(statSync(path).mtimeMs); } catch { return null; }
}
