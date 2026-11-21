import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { TOOLBOX } from '@idx/protocol/config-toolbox';
import {
  looseJson, mergeKey, parseCodexConfig, parseCommandText, parseMcpDocument, parseOpenCodeDocument, parseSkillText,
  type ToolboxIncoming,
} from '@idx/protocol/toolbox';

/** A project the app already knows. The scan only reads. */
export interface ScanProject { id: string; path: string }
export interface ScanResult { incoming: ToolboxIncoming[]; problems: string[] }

/**
 * Read-only look at the files each vendor documents. A missing file is normal. An unreadable one is a sentence.
 * Paths a vendor page did not name are not visited.
 */
export function scanAgents(home: string, projects: readonly ScanProject[]): ScanResult {
  const incoming: ToolboxIncoming[] = [];
  const problems: string[] = [];
  const push = (row: Omit<ToolboxIncoming, 'key'>): void => {
    if (!row.name.trim()) return;
    incoming.push({ ...row, key: mergeKey(row.kind, row.scope, row.projectId, row.name) });
  };

  mcpJson(join(home, '.claude.json'), 'claude', 'user', null, problems, push);
  skillsDir(join(home, '.claude', 'skills'), 'claude', 'user', null, problems, push);
  commandsDir(join(home, '.claude', 'commands'), 'claude', 'user', null, problems, push);
  mcpJson(join(home, '.cursor', 'mcp.json'), 'cursor', 'user', null, problems, push);
  mcpJson(join(home, '.gemini', 'settings.json'), 'gemini', 'user', null, problems, push);
  skillsDir(join(home, '.gemini', 'skills'), 'gemini', 'user', null, problems, push);
  skillsDir(join(home, '.agents', 'skills'), 'gemini', 'user', null, problems, push);
  codexToml(join(home, '.codex', 'config.toml'), 'user', null, home, problems, push);
  hooksFile(join(home, '.codex', 'hooks.json'), 'user', null, problems, push);

  for (const project of projects) {
    const root = project.path;
    mcpJson(join(root, '.mcp.json'), 'claude', 'project', project.id, problems, push);
    skillsDir(join(root, '.claude', 'skills'), 'claude', 'project', project.id, problems, push);
    commandsDir(join(root, '.claude', 'commands'), 'claude', 'project', project.id, problems, push);
    mcpJson(join(root, '.cursor', 'mcp.json'), 'cursor', 'project', project.id, problems, push);
    mcpJson(join(root, '.gemini', 'settings.json'), 'gemini', 'project', project.id, problems, push);
    skillsDir(join(root, '.gemini', 'skills'), 'gemini', 'project', project.id, problems, push);
    skillsDir(join(root, '.agents', 'skills'), 'gemini', 'project', project.id, problems, push);
    codexToml(join(root, '.codex', 'config.toml'), 'project', project.id, home, problems, push);
    hooksFile(join(root, '.codex', 'hooks.json'), 'project', project.id, problems, push);
    openCode(join(root, 'opencode.json'), project.id, problems, push);
    openCode(join(root, 'opencode.jsonc'), project.id, problems, push);
  }
  return { incoming, problems };
}

type Push = (row: Omit<ToolboxIncoming, 'key'>) => void;

function readText(file: string, problems: string[]): string | null {
  try {
    const st = statSync(file);
    if (!st.isFile()) return null;
    if (st.size > TOOLBOX.maxFileBytes) {
      problems.push(TOOLBOX.copy.foundProblem(file));
      return null;
    }
    return readFileSync(file, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    problems.push(TOOLBOX.copy.foundProblem(file));
    return null;
  }
}

function mcpJson(file: string, from: string, scope: 'user' | 'project', projectId: string | null, problems: string[], push: Push): void {
  const text = readText(file, problems);
  if (text === null) return;
  let json: unknown;
  try { json = looseJson(text); } catch { problems.push(TOOLBOX.copy.foundProblem(file)); return; }
  for (const server of parseMcpDocument(json)) push(serverRow(server, from, scope, projectId));
}

function openCode(file: string, projectId: string, problems: string[], push: Push): void {
  const text = readText(file, problems);
  if (text === null) return;
  let json: unknown;
  try { json = looseJson(text); } catch { problems.push(TOOLBOX.copy.foundProblem(file)); return; }
  for (const server of parseOpenCodeDocument(json)) push(serverRow(server, 'opencode', 'project', projectId));
}

function serverRow(server: { name: string; command?: string | undefined; args: string[]; env: Record<string, string>; url?: string | undefined; enabled: boolean }, from: string, scope: 'user' | 'project', projectId: string | null): Omit<ToolboxIncoming, 'key'> {
  return {
    kind: 'server', name: server.name, about: server.url && !server.command ? 'Remote tool server' : 'Tool server',
    fromAgent: from, scope, projectId, enabledThere: server.enabled,
    ...(server.command ? { command: server.command } : {}), args: server.args, env: server.env, ...(server.url ? { url: server.url } : {}),
  };
}

function skillsDir(dir: string, from: string, scope: 'user' | 'project', projectId: string | null, problems: string[], push: Push): void {
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { return; }
  for (const name of names) {
    const text = readText(join(dir, name, 'SKILL.md'), problems);
    if (text === null) continue;
    const skill = parseSkillText(name, text);
    push({ kind: 'skill', name: skill.name, about: skill.about, fromAgent: from, scope, projectId, enabledThere: true, body: skill.body });
  }
}

function commandsDir(dir: string, from: string, scope: 'user' | 'project', projectId: string | null, problems: string[], push: Push): void {
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (!name.endsWith('.md')) continue;
    const text = readText(join(dir, name), problems);
    if (text === null) continue;
    const command = parseCommandText(name, text);
    push({ kind: 'command', name: command.name, about: command.about, fromAgent: from, scope, projectId, enabledThere: true, text: command.text });
  }
}

function codexToml(file: string, scope: 'user' | 'project', projectId: string | null, home: string, problems: string[], push: Push): void {
  const text = readText(file, problems);
  if (text === null) return;
  const parsed = parseCodexConfig(text);
  for (const server of parsed.servers) push(serverRow(server, 'codex', scope, projectId));
  for (const skill of parsed.skillPaths) {
    const path = skill.path.startsWith('~/') ? join(home, skill.path.slice(2)) : skill.path;
    const direct = readText(join(path, 'SKILL.md'), problems);
    if (direct !== null) {
      const one = parseSkillText(path.split('/').pop() || 'skill', direct);
      push({ kind: 'skill', name: one.name, about: one.about, fromAgent: 'codex', scope, projectId, enabledThere: skill.enabled, body: one.body });
      continue;
    }
    skillsDir(path, 'codex', scope, projectId, problems, (row) => push({ ...row, enabledThere: skill.enabled && row.enabledThere }));
  }
}

function hooksFile(file: string, scope: 'user' | 'project', projectId: string | null, problems: string[], push: Push): void {
  const text = readText(file, problems);
  if (text === null || text.trim() === '' || text.trim() === '{}' || text.trim() === '[]') return;
  push({
    kind: 'plugin', name: 'Codex hooks', about: TOOLBOX.copy.notPortableHooks, fromAgent: 'codex', scope, projectId, enabledThere: true,
    notPortable: [{ kind: 'hooks', reason: TOOLBOX.copy.notPortableHooks }],
  });
}
