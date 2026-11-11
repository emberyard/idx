import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ACCOUNT_KIND_INFO, CONNECTIONS, MCP, cursorBuildIsOld, type AccountKindId } from '@idx/protocol/config';
import { compareVersions } from '@idx/protocol/config-compat';
import type { AccountStatus, ConnectionsOverview, McpServer, PhoneRemoteStatus } from '@idx/protocol/schemas';
import type { Run } from '../claude/cli-service.js';

/** A CLI the overview may name. Cursor's build floor lives on CURSOR_CLI. */
export const CONNECTION_CLIS = [
  { id: 'claude', label: 'Claude' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'grok', label: 'Grok' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'codex', label: 'Codex' },
  { id: 'kimi', label: 'Kimi' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'agy', label: 'Antigravity' },
] as const;

export interface LocatedCli { found: boolean; path?: string | undefined; version?: string | undefined }

const clip = (s: string): string => s.replace(/\s+/g, ' ').trim().slice(0, CONNECTIONS.textMax);

const versionOf = (stdout: string): string | undefined =>
  /(\d{4}\.\d{2}\.\d{2}(?:-[\w.]+)?|\d+\.\d+\.\d+[\w.-]*)/.exec(stdout)?.[1];

/** `--version` only. A located row that already has a version is not run again. */
export async function probeClis(
  locate: (id: (typeof CONNECTION_CLIS)[number]['id']) => Promise<LocatedCli>,
  run: Run,
  /** IDX-1167: CLIs left out of the page (Codex while its Labs switch is Off). */
  skip: ReadonlySet<string> = new Set(),
): Promise<{ id: string; label: string; found: boolean; version?: string | undefined; unreadable: boolean }[]> {
  const out = [];
  for (const cli of CONNECTION_CLIS) {
    if (skip.has(cli.id)) continue;
    const located: LocatedCli = await locate(cli.id).catch(() => ({ found: false }));
    if (!located.found || !located.path) { out.push({ id: cli.id, label: cli.label, found: false, unreadable: false }); continue; }
    if (located.version) { out.push({ id: cli.id, label: cli.label, found: true, version: located.version, unreadable: false }); continue; }
    const ran = await run(located.path, ['--version'], CONNECTIONS.versionTimeoutMs).catch(() => undefined);
    const version = ran && ran.code === 0 && !ran.timedOut ? versionOf(ran.stdout) : undefined;
    out.push({ id: cli.id, label: cli.label, found: true, ...(version ? { version } : {}), unreadable: !version });
  }
  return out;
}

function staleVersion(id: string, version: string | undefined): boolean {
  if (!version) return false;
  if (id === 'cursor') return cursorBuildIsOld(version);
  const min = CONNECTIONS.minVersions[id];
  return min !== undefined && compareVersions(version, min) < 0;
}

function cliHint(row: { id: string; label: string; found: boolean; version?: string | undefined; unreadable: boolean }): string {
  if (!row.found) return CONNECTIONS.copy.missing(row.label);
  if (row.unreadable) return CONNECTIONS.copy.versionUnreadable(row.label);
  if (staleVersion(row.id, row.version)) return CONNECTIONS.copy.stale(row.label);
  return '';
}

/** Names under `mcpServers` in the project's `.mcp.json`. Values are never read (they can hold secrets). */
export async function mcpNames(projectPath: string): Promise<string[]> {
  try {
    const json = JSON.parse(await readFile(join(projectPath, '.mcp.json'), 'utf8')) as { mcpServers?: unknown };
    const servers = json.mcpServers;
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return [];
    return Object.keys(servers).filter((name) => name.trim() !== '').slice(0, CONNECTIONS.maxServers);
  } catch {
    return [];
  }
}

export interface OverviewInput {
  now: number;
  accounts: { id: string; label: string; kind: AccountKindId }[];
  last: AccountStatus[];
  projects: { id: string; name: string; servers: string[] }[];
  /** Live tool servers for a Claude chat, or null when that chat is not running. */
  live: { projectId: string; servers: McpServer[] }[];
  phone: PhoneRemoteStatus;
  clis: { id: string; label: string; found: boolean; version?: string | undefined; unreadable: boolean }[];
}

const signWord = (state: string | undefined): string => CONNECTIONS.copy.signIn[state ?? 'not-checked'] ?? CONNECTIONS.copy.signIn.unknown!;

function lastCheck(at: number | undefined, now: number): { text: string; old: boolean } {
  if (at === undefined) return { text: CONNECTIONS.copy.notChecked, old: true };
  const old = now - at > CONNECTIONS.staleAfterMs;
  const when = new Date(at).toISOString().slice(0, CONNECTIONS.clockChars).replace('T', ' ');
  return { text: old ? `${when} · ${CONNECTIONS.copy.oldCheck}` : when, old };
}

function serverState(status: string | undefined): string {
  if (!status) return CONNECTIONS.copy.listed;
  return MCP.statusLabels[status] ?? status;
}

function badServer(state: string): boolean {
  return state === MCP.statusLabels.failed || state === MCP.statusLabels['needs-auth'] || state === 'failed' || state === 'needs-auth';
}

/** Puts the rows and the one next step together. No disk, no process. */
export function assembleOverview(input: OverviewInput): ConnectionsOverview {
  const c = CONNECTIONS.copy;
  const last = new Map(input.last.map((s) => [s.id, s]));
  const accounts = input.accounts.slice(0, CONNECTIONS.maxAccounts).map((a) => {
    const st = last.get(a.id);
    const check = lastCheck(st?.checkedAt, input.now);
    const info = ACCOUNT_KIND_INFO[a.kind];
    return {
      id: a.id,
      label: clip(a.label),
      cli: clip(info?.label ?? a.kind),
      signIn: signWord(st?.state),
      plan: clip(st?.details?.plan ?? c.notReported),
      lastCheck: clip(check.text),
      old: check.old,
      needsSignIn: st?.state === 'not-signed-in' || st?.state === 'expired',
    };
  });
  const liveByProject = new Map<string, Map<string, string>>();
  for (const row of input.live) {
    const map = liveByProject.get(row.projectId) ?? new Map<string, string>();
    for (const server of row.servers) map.set(server.name, server.status);
    liveByProject.set(row.projectId, map);
  }
  const projects = input.projects.slice(0, CONNECTIONS.maxProjects).map((p) => {
    const names = new Map<string, string>();
    for (const name of p.servers) names.set(name, serverState(undefined));
    for (const [name, status] of liveByProject.get(p.id) ?? []) names.set(name, serverState(status));
    return {
      id: p.id,
      name: clip(p.name),
      servers: [...names].slice(0, CONNECTIONS.maxServers).map(([name, state]) => ({ name: clip(name), state: clip(state) })),
    };
  });
  const ts = input.phone.tailscale;
  const address = input.phone.lanUrls[0]
    ?? (ts.running && ts.serving === true && ts.dnsName ? `https://${ts.dnsName}` : undefined)
    ?? (input.phone.listening === 'loopback' ? `http://127.0.0.1:${input.phone.port}` : undefined);
  const names = input.phone.devices.map((d) => clip(d.name)).slice(0, CONNECTIONS.maxPhones);
  const reachable = input.phone.listening !== 'off' && !input.phone.error;
  const clis = input.clis.map((row) => ({
    id: row.id,
    label: row.label,
    version: clip(row.version ?? (row.found ? c.noVersion : c.notInstalled)),
    hint: clip(cliHint(row)),
  }));
  const missing = input.clis.find((row) => !row.found);
  const unreadable = input.clis.find((row) => row.found && row.unreadable);
  const stale = input.clis.find((row) => staleVersion(row.id, row.version));
  const sign = accounts.find((a) => a.needsSignIn);
  const check = accounts.find((a) => a.old);
  const mcpBad = projects.some((p) => p.servers.some((s) => badServer(s.state)));
  const next = missing ? c.stepMissing(missing.label)
    : unreadable ? c.stepNoVersion(unreadable.label)
      : stale ? c.stepStale(stale.label)
        : sign ? c.stepSignIn
          : check ? c.stepCheck
            : mcpBad ? c.stepMcp
              : !reachable ? c.stepPhone
                : c.stepOk;
  return {
    accounts: accounts.map(({ old: _o, needsSignIn: _n, ...row }) => row),
    projects: projects.map(({ id, name, servers }) => ({ id, name, servers })),
    phone: {
      paired: input.phone.devices.length,
      names,
      reachable,
      address: clip(address ?? c.noAddress),
      line: clip(`${input.phone.devices.length === 0 ? c.nonePaired : c.paired(input.phone.devices.length)}. ${reachable ? c.reachable : c.notReachable}. ${address ?? c.noAddress}`),
    },
    clis,
    next: clip(next),
  };
}

export function liveServers(
  sessions: { id: string; projectId: string; kind: string }[],
  ask: (sessionId: string) => Promise<{ sessionId: string | null; servers: McpServer[] }>,
): Promise<{ projectId: string; servers: McpServer[] }[]> {
  const claude = sessions.filter((s) => s.kind === 'claude').slice(0, CONNECTIONS.maxProjects);
  return Promise.all(claude.map(async (s) => {
    try {
      const got = await ask(s.id);
      if (got.sessionId !== s.id) return null;
      return { projectId: s.projectId, servers: got.servers };
    } catch {
      return null;
    }
  })).then((rows) => rows.filter((r): r is { projectId: string; servers: McpServer[] } => r !== null));
}
