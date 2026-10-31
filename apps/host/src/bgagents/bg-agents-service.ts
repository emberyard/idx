import { parseBgAgents, projectFor } from '@idx/protocol/bg-agents';
import { BG_AGENTS } from '@idx/protocol/config-bg-agents';
import type { BgAgent, BgAgentsResult, Project } from '@idx/protocol/schemas';
import type { Run } from '../claude/cli-service.js';
import type { Log } from '../context.js';
import type { LabsService } from '../labs/labs-service.js';

export interface BgAgentsDeps {
  labs: Pick<LabsService, 'state' | 'allows'>;
  /** Throws when no usable claude exists (`ClaudeCliService.ensure`). */
  claudePath: () => Promise<string>;
  run: Run;
  projects: { list(opts?: { includeArchived?: boolean }): Project[] };
  now: () => number;
  log?: Log | undefined;
}

const off = (): BgAgentsResult => ({ enabled: false, state: 'off', agents: [], dropped: 0, claudePath: null, readAt: null });

/**
 * IDX-236: Background agents (Labs `agents.background`, ships Off). Asks the Claude CLI for its own list (`claude agents --json`, shape unverified, see
 * config-bg-agents.ts) when the view asks, never at host start and never on a timer of its own. The only action is Stop, and only for an id that a fresh
 * listing shows as running or waiting; the id is one argv entry (no shell). Nothing is written to disk or the database.
 */
export class BgAgentsService {
  constructor(private readonly d: BgAgentsDeps) {}

  async list(): Promise<BgAgentsResult> {
    if (this.d.labs.state(BG_AGENTS.labId) === 'off') return off();
    return (await this.read()).result;
  }

  async stop(id: string): Promise<BgAgentsResult> {
    if (this.d.labs.state(BG_AGENTS.labId) === 'off') return off();
    const first = await this.read();
    const hit = first.result.agents.find((a) => a.id === id);
    // The id must be one the CLI just listed and the Labs switch must allow its project; anything else stops nothing.
    if (!first.path || !BG_AGENTS.idPattern.test(id) || !hit || (hit.status !== 'running' && hit.status !== 'waiting')) return { ...first.result, stopped: 'not-listed' };
    const r = await this.d.run(first.path, BG_AGENTS.cli.stopArgs(id), BG_AGENTS.cli.timeoutMs);
    const after = await this.read();
    const gone = after.result.agents.find((a) => a.id === id);
    const stopped = r.code === 0 && (!gone || (gone.status !== 'running' && gone.status !== 'waiting')) ? 'stopped' : 'failed';
    if (stopped === 'failed') this.d.log?.(`background agent stop did not take effect (exit ${r.code ?? 'none'}${r.timedOut ? ', timed out' : ''})`);
    return { ...after.result, stopped };
  }

  private async read(): Promise<{ result: BgAgentsResult; path: string | null }> {
    const base = { enabled: true, agents: [] as BgAgent[], dropped: 0, claudePath: null as string | null, readAt: null as number | null };
    let path: string;
    try { path = await this.d.claudePath(); } catch { return { result: { ...base, state: 'no-cli' }, path: null }; }
    const r = await this.d.run(path, BG_AGENTS.cli.listArgs, BG_AGENTS.cli.timeoutMs);
    const parsed = r.code === 0 && !r.timedOut ? parseBgAgents(r.stdout) : ({ ok: false } as const);
    if (!parsed.ok) {
      this.d.log?.(`background agents: unreadable listing (exit ${r.code ?? 'none'}${r.timedOut ? ', timed out' : ''})`);
      return { result: { ...base, state: 'unreadable', claudePath: path }, path };
    }
    const projects = this.d.projects.list().map((p) => ({ id: p.id, path: p.path }));
    let agents: BgAgent[] = parsed.agents.map((a) => ({ ...a, projectId: projectFor(a.cwd, projects) }));
    // Limited (projects): an agent in a project the switch does not cover is not shown; a folder that is no project is shown only when the switch is On for all.
    agents = agents.filter((a) => (a.projectId ? this.d.labs.allows(BG_AGENTS.labId, { projectId: a.projectId }) : this.d.labs.allows(BG_AGENTS.labId, {})));
    return { result: { ...base, state: 'ok', agents: agents.slice(0, BG_AGENTS.maxAgents), dropped: parsed.dropped, claudePath: path, readAt: this.d.now() }, path };
  }
}
