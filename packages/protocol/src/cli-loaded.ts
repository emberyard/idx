import { CLI_LOADED } from './config.js';
import type { CliLoaded, LoadedGroup, LoadedItem, LoadedKind } from './schemas/entities.js';

/**
 * IDX-239: what a CLI loaded, as a CliLoaded. Structural and forgiving on purpose: each input names only the fields read, a newer SDK adding
 * fields changes nothing, and a part that is missing or has the wrong shape makes ITS group `notReported`; it never throws and never turns
 * "the CLI did not say" into "nothing is loaded".
 */
export interface LoadedInputs {
  /** SDK `supportedCommands()` (skills and commands; `builtin` marks the CLI's own). */
  commands?: unknown;
  /** SDK `supportedAgents()`. */
  agents?: unknown;
  /** The `get_hooks_listing` answer (`{ hooks: [...] }`). */
  hooks?: unknown;
  /** Paths of the memory files in the window (`getContextUsage({ detail: 'full' }).memoryFiles`). */
  memoryFiles?: unknown;
}

const rec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const oneLine = (s: string | undefined): string | undefined => (s === undefined ? undefined : s.replace(/\s+/g, ' ').trim() || undefined);

function group(kind: LoadedKind, items: LoadedItem[] | null): LoadedGroup {
  if (items === null) return { kind, status: 'notReported', items: [] };
  const shown = items.slice(0, CLI_LOADED.itemsMax);
  const more = items.length - shown.length;
  return { kind, status: 'listed', items: shown, ...(more > 0 ? { more } : {}) };
}

/** A list under `key` of the input, or null when it is not a list at all. */
const listOf = (v: unknown): unknown[] | null => (Array.isArray(v) ? v : null);

const basename = (p: string): string => p.replace(/\/+$/, '').split('/').pop() || p;

function memoryItems(raw: unknown): LoadedItem[] | null {
  const list = listOf(raw);
  if (!list) return null;
  const items: LoadedItem[] = [];
  for (const f of list) {
    const path = rec(f) ? str(f.path) : str(f);
    if (path) items.push({ name: basename(path), detail: path, path });
  }
  return items;
}

function hookItems(raw: unknown): LoadedItem[] | null {
  const list = rec(raw) ? listOf(raw.hooks) : null;
  if (!list) return null;
  const items: LoadedItem[] = [];
  for (const h of list) {
    if (!rec(h)) continue;
    const event = str(h.event);
    if (!event) continue;
    const matcher = str(h.matcher);
    const source = [str(h.sourceLabel), str(h.pluginName)].filter(Boolean).join(' · ');
    const detail = oneLine(str(h.displayText) ?? str(h.commandText));
    items.push({
      name: matcher ? `${event} · ${matcher}` : event,
      ...(detail ? { detail } : {}),
      ...(source ? { source } : {}),
      ...(h.disabled === true ? { disabled: true } : {}),
    });
  }
  return items;
}

function agentItems(raw: unknown): LoadedItem[] | null {
  const list = listOf(raw);
  if (!list) return null;
  const items: LoadedItem[] = [];
  for (const a of list) {
    const name = rec(a) ? str(a.name) : undefined;
    if (!name || !rec(a)) continue;
    const detail = oneLine(str(a.description));
    items.push({ name, ...(detail ? { detail } : {}), ...(str(a.model) ? { source: String(a.model) } : {}) });
  }
  return items;
}

/** Skills and custom commands (not the CLI's own) and the CLI's own commands, split by the CLI's `builtin` flag. */
function commandItems(raw: unknown): { own: LoadedItem[]; builtin: LoadedItem[] } | null {
  const list = listOf(raw);
  if (!list) return null;
  const own: LoadedItem[] = [];
  const builtin: LoadedItem[] = [];
  for (const c of list) {
    const name = rec(c) ? str(c.name) : undefined;
    if (!name || !rec(c)) continue;
    const detail = oneLine(str(c.description));
    const isBuiltin = c.builtin === true;
    (isBuiltin ? builtin : own).push({ name: `/${name}`, ...(detail ? { detail } : {}), ...(isBuiltin ? { scope: 'builtin' as const } : {}) });
  }
  return { own, builtin };
}

export function claudeCliLoaded(inputs: LoadedInputs, sessionId: string, now: number): CliLoaded {
  const cmds = commandItems(inputs.commands);
  return {
    sessionId, cli: 'claude', takenAt: now,
    groups: [
      group('memory', memoryItems(inputs.memoryFiles)),
      group('hooks', hookItems(inputs.hooks)),
      group('skills', cmds?.own ?? null),
      group('agents', agentItems(inputs.agents)),
      group('commands', cmds?.builtin ?? null),
    ],
  };
}

/** Gemini, Grok, Cursor: the slash commands the ACP session advertised; the rest is not reported. Antigravity (terminal): nothing is reported. */
export function commandsOnlyLoaded(commands: readonly { name: string; description?: string | undefined }[] | null, sessionId: string, cli: string, now: number): CliLoaded {
  const items: LoadedItem[] | null = commands === null ? null : commands.filter((c) => c.name).map((c) => {
    const detail = oneLine(c.description);
    return { name: c.name.startsWith('/') ? c.name : `/${c.name}`, ...(detail ? { detail } : {}) };
  });
  return {
    sessionId, cli, takenAt: now,
    groups: CLI_LOADED.order.map((kind) => (kind === 'commands' ? group('commands', items) : group(kind, null))),
  };
}
