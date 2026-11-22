import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { APP_MEMORY } from '@idx/protocol/config-memory';
import { TOOLBOX } from '@idx/protocol/config-toolbox';
import { cloudAccount } from '@idx/protocol/config-toolbox-compat';
import {
  looseJson, maskSecrets, mergeKey, parseCodexConfig, parseCommandText, parseMcpDocument, parseOpenCodeDocument, parseSkillText,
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
  skillsDir(join(home, '.cursor', 'skills'), 'cursor', 'user', null, problems, push);
  mcpJson(join(home, '.gemini', 'settings.json'), 'gemini', 'user', null, problems, push);
  geminiExtensions(join(home, '.gemini', 'extensions'), 'user', null, problems, push);
  skillsDir(join(home, '.gemini', 'skills'), 'gemini', 'user', null, problems, push);
  skillsDir(join(home, '.agents', 'skills'), 'gemini', 'user', null, problems, push);
  codexToml(join(home, '.codex', 'config.toml'), 'codex', 'user', null, home, problems, push);
  hooksFile(join(home, '.codex', 'hooks.json'), 'codex', 'Codex hooks', 'user', null, problems, push);
  grokToml(join(home, '.grok', 'config.toml'), 'user', null, problems, push);
  skillsDir(join(home, '.grok', 'skills'), 'grok', 'user', null, problems, push);
  pluginDir(join(home, '.grok', 'plugins'), 'grok', 'Grok plugins', 'user', null, problems, push);
  hooksDir(join(home, '.grok', 'hooks'), 'grok', 'Grok hooks', 'user', null, problems, push);
  mcpJson(join(home, '.kimi-code', 'mcp.json'), 'kimi', 'user', null, problems, push);
  mcpJson(join(home, '.kimi', 'mcp.json'), 'kimi', 'user', null, problems, push);
  skillsDir(join(home, '.kimi-code', 'skills'), 'kimi', 'user', null, problems, push);
  skillsDir(join(home, '.kimi', 'skills'), 'kimi', 'user', null, problems, push);
  pluginDir(join(home, '.config', 'opencode', 'plugin'), 'opencode', 'OpenCode plugins', 'user', null, problems, push);
  memoryFile(join(home, '.claude', 'CLAUDE.md'), 'claude', 'user', null, problems, push);
  memoryFile(join(home, '.gemini', 'GEMINI.md'), 'gemini', 'user', null, problems, push);

  for (const project of projects) {
    const root = project.path;
    mcpJson(join(root, '.mcp.json'), 'claude', 'project', project.id, problems, push);
    skillsDir(join(root, '.claude', 'skills'), 'claude', 'project', project.id, problems, push);
    commandsDir(join(root, '.claude', 'commands'), 'claude', 'project', project.id, problems, push);
    mcpJson(join(root, '.cursor', 'mcp.json'), 'cursor', 'project', project.id, problems, push);
    skillsDir(join(root, '.cursor', 'skills'), 'cursor', 'project', project.id, problems, push);
    mcpJson(join(root, '.gemini', 'settings.json'), 'gemini', 'project', project.id, problems, push);
    geminiExtensions(join(root, '.gemini', 'extensions'), 'project', project.id, problems, push);
    skillsDir(join(root, '.gemini', 'skills'), 'gemini', 'project', project.id, problems, push);
    skillsDir(join(root, '.agents', 'skills'), 'gemini', 'project', project.id, problems, push);
    codexToml(join(root, '.codex', 'config.toml'), 'codex', 'project', project.id, home, problems, push);
    hooksFile(join(root, '.codex', 'hooks.json'), 'codex', 'Codex hooks', 'project', project.id, problems, push);
    skillsDir(join(root, '.grok', 'skills'), 'grok', 'project', project.id, problems, push);
    pluginDir(join(root, '.grok', 'plugins'), 'grok', 'Grok plugins', 'project', project.id, problems, push);
    hooksDir(join(root, '.grok', 'hooks'), 'grok', 'Grok hooks', 'project', project.id, problems, push);
    mcpJson(join(root, '.kimi-code', 'mcp.json'), 'kimi', 'project', project.id, problems, push);
    openCode(join(root, 'opencode.json'), project.id, problems, push);
    openCode(join(root, 'opencode.jsonc'), project.id, problems, push);
    pluginDir(join(root, '.opencode', 'plugin'), 'opencode', 'OpenCode plugins', 'project', project.id, problems, push);
    for (const rel of APP_MEMORY.files.project) memoryFile(join(root, rel), rel.endsWith('AGENTS.md') ? 'grok' : 'claude', 'project', project.id, problems, push);
    for (const rel of APP_MEMORY.owned.project) memoryFile(join(root, rel), 'gemini', 'project', project.id, problems, push);
    for (const rel of APP_MEMORY.owned.rules) rulesDir(join(root, rel), rel.includes('cursor') ? 'cursor' : rel.includes('grok') ? 'grok' : 'claude', project.id, problems, push);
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
  for (const server of parseMcpDocument(json)) push(serverRow(server, from, scope, projectId, file));
}

function openCode(file: string, projectId: string, problems: string[], push: Push): void {
  const text = readText(file, problems);
  if (text === null) return;
  let json: unknown;
  try { json = looseJson(text); } catch { problems.push(TOOLBOX.copy.foundProblem(file)); return; }
  for (const server of parseOpenCodeDocument(json)) push(serverRow(server, 'opencode', 'project', projectId, file));
}

function serverRow(server: { name: string; command?: string | undefined; args: string[]; env: Record<string, string>; url?: string | undefined; enabled: boolean; type?: string | undefined }, from: string, scope: 'user' | 'project', projectId: string | null, sourceFile: string): Omit<ToolboxIncoming, 'key'> {
  const cloud = cloudAccount({ name: server.name, command: server.command, url: server.url, type: server.type });
  return {
    kind: 'server', name: server.name, about: cloud.cloud ? (cloud.note ?? 'Account connector') : server.url && !server.command ? 'Remote tool server' : 'Tool server',
    fromAgent: from, scope, projectId, enabledThere: server.enabled,
    ...(server.command ? { command: server.command } : {}), args: server.args, env: server.env, ...(server.url ? { url: server.url } : {}),
    ...(cloud.cloud ? { cloud: true, cloudNote: cloud.note } : {}),
    sourceFile,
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

function codexToml(file: string, from: string, scope: 'user' | 'project', projectId: string | null, home: string, problems: string[], push: Push): void {
  const text = readText(file, problems);
  if (text === null) return;
  const parsed = parseCodexConfig(text);
  for (const server of parsed.servers) push(serverRow(server, from, scope, projectId, file));
  for (const skill of parsed.skillPaths) {
    const path = skill.path.startsWith('~/') ? join(home, skill.path.slice(2)) : skill.path;
    const direct = readText(join(path, 'SKILL.md'), problems);
    if (direct !== null) {
      const one = parseSkillText(path.split('/').pop() || 'skill', direct);
      push({ kind: 'skill', name: one.name, about: one.about, fromAgent: from, scope, projectId, enabledThere: skill.enabled, body: one.body });
      continue;
    }
    skillsDir(path, from, scope, projectId, problems, (row) => push({ ...row, enabledThere: skill.enabled && row.enabledThere }));
  }
}

function grokToml(file: string, scope: 'user' | 'project', projectId: string | null, problems: string[], push: Push): void {
  const text = readText(file, problems);
  if (text === null) return;
  for (const server of parseCodexConfig(text).servers) push(serverRow(server, 'grok', scope, projectId, file));
}

function hooksFile(file: string, from: string, name: string, scope: 'user' | 'project', projectId: string | null, problems: string[], push: Push): void {
  const text = readText(file, problems);
  if (text === null || text.trim() === '' || text.trim() === '{}' || text.trim() === '[]') return;
  push({
    kind: 'plugin', name, about: TOOLBOX.copy.notPortableHooks, fromAgent: from, scope, projectId, enabledThere: true,
    notPortable: [{ kind: 'hooks', reason: TOOLBOX.copy.notPortableHooks }],
  });
}

function hooksDir(dir: string, from: string, name: string, scope: 'user' | 'project', projectId: string | null, problems: string[], push: Push): void {
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { return; }
  if (names.length === 0) return;
  void problems;
  push({
    kind: 'plugin', name, about: TOOLBOX.copy.notPortableHooks, fromAgent: from, scope, projectId, enabledThere: true,
    notPortable: [{ kind: 'hooks', reason: TOOLBOX.copy.notPortableHooks }],
  });
}

function pluginDir(dir: string, from: string, name: string, scope: 'user' | 'project', projectId: string | null, problems: string[], push: Push): void {
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { return; }
  if (names.length === 0) return;
  skillsDir(dir, from, scope, projectId, problems, push);
  for (const entry of names) skillsDir(join(dir, entry, 'skills'), from, scope, projectId, problems, push);
  push({
    kind: 'plugin', name, about: 'Listed here. The program itself is not copied.', fromAgent: from, scope, projectId, enabledThere: true,
    notPortable: [{ kind: 'plugin', reason: 'The plugin program stays in that agent. Skills inside it can be brought in.' }],
  });
}

function geminiExtensions(dir: string, scope: 'user' | 'project', projectId: string | null, problems: string[], push: Push): void {
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { return; }
  for (const name of names) {
    mcpJson(join(dir, name, 'gemini-extension.json'), 'gemini', scope, projectId, problems, push);
    skillsDir(join(dir, name, 'skills'), 'gemini', scope, projectId, problems, push);
  }
}

function memoryFile(file: string, from: string, scope: 'user' | 'project', projectId: string | null, problems: string[], push: Push): void {
  const text = readText(file, problems);
  if (text === null || text.trim() === '') return;
  const masked = maskSecrets(text).slice(0, 2000);
  const name = file.split('/').pop() || 'note';
  push({ kind: 'memory', name, about: masked.slice(0, 160), fromAgent: from, scope, projectId, enabledThere: true, body: masked });
}

function rulesDir(dir: string, from: string, projectId: string, problems: string[], push: Push): void {
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (!name.endsWith('.md')) continue;
    memoryFile(join(dir, name), from, 'project', projectId, problems, push);
  }
}
