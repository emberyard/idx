import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { LeanLaunch } from '@idx/protocol/driver';

/**
 * ticket 1919: a worker the app starts does not load the person's own extras. Every process of them runs once per worker, on a Mac
 * already running several. Off for that worker only: their plugins (with the plugins' servers and hooks) and their own MCP servers.
 * A server their instructions (CLAUDE.md, personal or the folder's) or the task name by name stays. The project's own servers, the
 * settings-file hooks (they are the person's safeguards) and every chat the person starts are untouched. Read-only.
 */
export function leanLaunch(o: { cwd: string; env: Record<string, string | undefined>; mcpConfig?: string | undefined; task: string }): LeanLaunch {
  const own = o.env['CLAUDE_CONFIG_DIR'];
  const home = o.env['HOME'] ?? homedir();
  const dir = own ?? join(home, '.claude');
  const json = (file: string): Record<string, unknown> => {
    try { const v: unknown = JSON.parse(readFileSync(file, 'utf8')); return typeof v === 'object' && v !== null ? v as Record<string, unknown> : {}; } catch { return {}; }
  };
  const keys = (v: unknown): string[] => (typeof v === 'object' && v !== null ? Object.keys(v) : []);
  const servers = new Set([...keys(json(own ? join(own, '.claude.json') : join(home, '.claude.json'))['mcpServers']), ...(o.mcpConfig ? keys(json(o.mcpConfig)['mcpServers']) : [])]);
  let said = o.task;
  const read = (file: string): void => { try { said += `\n${readFileSync(file, 'utf8')}`; } catch { /* none there */ } };
  read(join(dir, 'CLAUDE.md'));
  for (let at = o.cwd; ; at = dirname(at)) {
    read(join(at, 'CLAUDE.md'));
    if (dirname(at) === at) break;
  }
  const named = (name: string): boolean => new RegExp(`(^|[^\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w-])`, 'i').test(said);
  return { plugins: keys(json(join(dir, 'settings.json'))['enabledPlugins']), mcpServers: [...servers].filter((n) => !named(n)) };
}
