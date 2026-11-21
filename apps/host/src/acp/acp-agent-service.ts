import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { ACP_CATALOG, ACP_COPY, acpMark, validateAcpArgs, validateAcpCommand, validateAcpEnv, validateAcpHomeEnv, type AcpCatalogEntry } from '@idx/protocol/config-acp-agents';
import type { AcpAgentRow, AcpAgentsAddParams, AcpCatalogRow } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import { conflict, notFound } from '../errors.js';
import type { ProfileService } from '../profiles/profile-service.js';

export interface AcpAgentServiceDeps {
  db: Db;
  now: () => number;
  profiles: ProfileService;
  env?: Readonly<Record<string, string | undefined>> | undefined;
}

interface Stored {
  id: string;
  name: string;
  command: string;
  alt_command: string | null;
  args_json: string;
  env_json: string;
  mark: string;
  catalog_id: string | null;
  home_env: string | null;
  version: string | null;
  note: string | null;
  created_at: number;
}

/** True when the command itself can be executed. A package name is never looked up. */
export async function commandOnPath(command: string, env: Readonly<Record<string, string | undefined>> = process.env): Promise<boolean> {
  if (command.includes('/')) {
    try { await access(command, constants.X_OK); return true; } catch { return false; }
  }
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (dir === '') continue;
    try { await access(join(dir, command), constants.X_OK); return true; } catch { /* next directory */ }
  }
  return false;
}

function installedWhy(runner: 'npx' | 'uvx' | 'path', command: string, version: string | undefined, onPath: boolean): string {
  if (runner === 'npx' || runner === 'uvx') {
    const listed = version ? ` The registry lists ${version}.` : '';
    return onPath
      ? `${runner} is installed.${listed} The app does not install the package until a chat starts.`
      : `${runner} was not found.${listed} The app does not install the package until a chat starts.`;
  }
  const listed = version ? ` The registry lists ${version}.` : '';
  return onPath ? `${command} is on PATH.${listed}` : `${command} is not installed.${listed}`;
}

/** Agents added by a command, or picked from the public registry. Adding stores a row. It does not download. */
export class AcpAgentService {
  constructor(private readonly deps: AcpAgentServiceDeps) {}

  private env(): Readonly<Record<string, string | undefined>> { return this.deps.env ?? process.env; }

  async list(): Promise<AcpAgentRow[]> {
    const rows = this.deps.db.prepare('SELECT * FROM acp_agents ORDER BY created_at, id').all() as Stored[];
    const out: AcpAgentRow[] = [];
    for (const r of rows) out.push(this.toRow(r, await this.onPath(r)));
    return out;
  }

  async catalog(): Promise<AcpCatalogRow[]> {
    const added = new Set((this.deps.db.prepare('SELECT catalog_id FROM acp_agents WHERE catalog_id IS NOT NULL').all() as Array<{ catalog_id: string }>).map((r) => r.catalog_id));
    const out: AcpCatalogRow[] = [];
    for (const e of ACP_CATALOG) {
      const probe = e.runner === 'path' ? e.command : e.runner;
      const onPath = await commandOnPath(probe, this.env());
      out.push({
        id: e.id, name: e.name, version: e.version, runner: e.runner, command: e.command, args: [...e.args], mark: e.mark, note: e.note,
        added: added.has(e.id), installedWhy: installedWhy(e.runner, e.command, e.version, onPath),
      });
    }
    return out;
  }

  async add(p: AcpAgentsAddParams): Promise<AcpAgentRow> {
    const home = validateAcpHomeEnv(p.homeEnv);
    if (!home.ok) throw conflict(home.error);
    let id: string;
    let name: string;
    let command: string;
    let alt: string | undefined;
    let args: string[];
    let env: Record<string, string>;
    let mark: string;
    let catalogId: string | undefined;
    let version: string | undefined;
    let note: string | undefined;
    if (p.catalogId) {
      const entry = ACP_CATALOG.find((e) => e.id === p.catalogId);
      if (!entry) throw notFound('agent', p.catalogId);
      if (this.deps.db.prepare('SELECT 1 FROM acp_agents WHERE id = ? OR catalog_id = ?').get(entry.id, entry.id)) throw conflict(ACP_COPY.alreadyAdded);
      id = entry.id;
      name = entry.name;
      command = entry.command;
      alt = entry.altCommand;
      args = [...entry.args];
      env = { ...entry.env };
      mark = entry.mark;
      catalogId = entry.id;
      version = entry.version;
      note = entry.note;
    } else {
      const named = (p.name ?? '').trim();
      if (named === '') throw conflict(ACP_COPY.nameEmpty);
      const cmd = validateAcpCommand(p.command ?? '');
      if (!cmd.ok) throw conflict(cmd.error);
      const parsedArgs = validateAcpArgs(p.args ?? '');
      if (!parsedArgs.ok) throw conflict(parsedArgs.error);
      const parsedEnv = validateAcpEnv(p.env ?? '');
      if (!parsedEnv.ok) throw conflict(parsedEnv.error);
      id = `c-${randomUUID().replace(/-/g, '').slice(0, 8)}`;
      name = named.slice(0, 80);
      command = cmd.value;
      args = parsedArgs.value;
      env = parsedEnv.value;
      mark = acpMark(name);
    }
    const profileId = randomUUID();
    const config: Record<string, string> = { acpAgentId: id, acpName: name, acpMark: mark };
    if (home.value) config.acpHomeEnv = home.value;
    this.deps.db.transaction(() => {
      this.deps.db.prepare(`INSERT INTO acp_agents (id, name, command, alt_command, args_json, env_json, mark, catalog_id, home_env, version, note, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        id, name, command, alt ?? null, JSON.stringify(args), JSON.stringify(env), mark, catalogId ?? null, home.value ?? null, version ?? null, note ?? null, this.deps.now(),
      );
      this.deps.db.prepare(`INSERT INTO profiles (id, label, provider, env, kind, config) VALUES (?, ?, 'acp', '{}', 'acp', ?)`).run(profileId, name, JSON.stringify(config));
    })();
    const stored = this.must(id);
    return this.toRow(stored, await this.onPath(stored));
  }

  remove(id: string): void {
    this.must(id);
    const n = this.deps.db.prepare(`SELECT count(*) AS n FROM sessions s JOIN profiles p ON p.id = s.profile_id WHERE json_extract(p.config, '$.acpAgentId') = ?`).get(id) as { n: number };
    if (n.n > 0) throw conflict(ACP_COPY.removeChats);
    const profiles = this.deps.db.prepare(`SELECT id, kind FROM profiles WHERE json_extract(config, '$.acpAgentId') = ?`).all(id) as Array<{ id: string; kind: string }>;
    for (const p of profiles) {
      if (p.kind === 'acp-home') this.deps.profiles.delete(p.id);
    }
    this.deps.db.transaction(() => {
      for (const p of profiles) {
        if (p.kind === 'acp-home') continue;
        this.deps.db.prepare('DELETE FROM account_consents WHERE profile_id = ?').run(p.id);
        this.deps.db.prepare('DELETE FROM profiles WHERE id = ?').run(p.id);
      }
      this.deps.db.prepare('DELETE FROM acp_agents WHERE id = ?').run(id);
    })();
  }

  require(id: string): { name: string; command: string; altCommand?: string; args: string[]; env: Record<string, string> } {
    const r = this.must(id);
    return { name: r.name, command: r.command, ...(r.alt_command ? { altCommand: r.alt_command } : {}), args: JSON.parse(r.args_json) as string[], env: JSON.parse(r.env_json) as Record<string, string> };
  }

  private must(id: string): Stored {
    const r = this.deps.db.prepare('SELECT * FROM acp_agents WHERE id = ?').get(id) as Stored | undefined;
    if (!r) throw notFound('agent', id);
    return r;
  }

  private async onPath(r: Stored): Promise<boolean> {
    const entry = r.catalog_id ? ACP_CATALOG.find((e) => e.id === r.catalog_id) : undefined;
    const probe = entry && entry.runner !== 'path' ? entry.runner : r.command;
    return commandOnPath(probe, this.env());
  }

  private toRow(r: Stored, onPath?: boolean): AcpAgentRow {
    const entry: AcpCatalogEntry | undefined = r.catalog_id ? ACP_CATALOG.find((e) => e.id === r.catalog_id) : undefined;
    const runner = entry?.runner ?? (r.command === 'npx' || r.command === 'uvx' ? r.command : 'path');
    const profile = this.deps.db.prepare(`SELECT id FROM profiles WHERE kind = 'acp' AND json_extract(config, '$.acpAgentId') = ?`).get(r.id) as { id: string } | undefined;
    const why = installedWhy(runner, r.command, r.version ?? undefined, onPath ?? false);
    return {
      id: r.id, name: r.name, command: r.command, ...(r.alt_command ? { altCommand: r.alt_command } : {}),
      args: JSON.parse(r.args_json) as string[], env: JSON.parse(r.env_json) as Record<string, string>, mark: r.mark,
      ...(r.catalog_id ? { catalogId: r.catalog_id } : {}), ...(r.home_env ? { homeEnv: r.home_env } : {}),
      ...(r.version ? { version: r.version } : {}), ...(r.note ? { note: r.note } : {}),
      profileId: profile?.id ?? '', installedWhy: why,
    };
  }
}
