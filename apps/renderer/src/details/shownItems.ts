import { AGENT_SHOWN, CLI_BRIDGE } from '#config';
import { idxReadToolOf } from '@idx/protocol/config-control';
import { toolJson } from '../master/findRows';
import { basename } from '../lib/fileUrl';

/**
 * ticket 1948: a file or page an agent wants the person to see, read from its own call to the app's tools (so it is there after a reload).
 * The chat draws it as one line with an Open button; nothing opens by itself. `projectId` null = the chat's project.
 */
export type Shown =
  | { type: 'file'; projectId: string | null; path: string; dir: boolean; name: string }
  | { type: 'page'; projectId: string | null; url: string; name: string };

const rec = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

/** Null for every other tool, a call still running or refused, and a browser step that opened nothing new. */
export function shownOf(tool: string, input: unknown, result: { output: unknown; isError?: boolean | undefined } | undefined): Shown | null {
  const name = idxReadToolOf(tool, CLI_BRIDGE.serverName, AGENT_SHOWN.tools);
  if (name === null || !result || result.isError) return null;
  const asked = rec(input);
  const told = rec(typeof result.output === 'string' ? toolJson(result.output) : toolJson(JSON.stringify(result.output)));
  const projectId = str(told.projectId) ?? str(asked.projectId);
  if (name === 'idx_file_reveal') {
    const path = str(told.path) ?? str(asked.path);
    return path ? { type: 'file', projectId, path, dir: told.dir === true, name: basename(path) || path } : null;
  }
  const url = asked.op === 'open' ? str(told.url) ?? str(asked.url) : null;
  return url ? { type: 'page', projectId, url, name: str(told.title) ?? (basename(url.replace(/[?#].*$/, '').replace(/\/+$/, '')) || url) } : null;
}

/** One line per thing: a page reloaded or a file offered twice in a turn keeps its newest line. */
export const shownKey = (s: Shown): string => `${s.type}:${s.projectId ?? ''}:${s.type === 'file' ? s.path : s.url}`;
