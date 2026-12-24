import { APPROVALS } from '@idx/protocol/config';
import { AlwaysAllowMemory } from '@idx/protocol/command-steps';
import { editPathsOf, editsAutoAllowed } from '@idx/protocol/safe-path';

/**
 * Ticket 1956: the one "Always allow" memory for every CLI that does not keep its own (Claude writes rules itself). Kept per chat in the
 * database, so a CLI that stopped or restarted does not forget it. It covers what the card's button says (`alwaysScope`): a shell command's
 * patterns or the exact command, any other tool by name; Cursor the exact request. An edit never covers a delete or a move. The CLI is always answered "allow once", so every later
 * request still reaches the app, where the held lists and the risk rules come first.
 */
export interface AlwaysStore {
  ledgerGet(key: string): string | undefined;
  ledgerSet(key: string, value: string | undefined): void;
}
export interface AlwaysAsk { tool: string; input: unknown; title?: string | undefined }
interface Kept { tool: string; command: string | null; title?: string | undefined }

const KEY = (sessionId: string): string => `alwaysAllow:${sessionId}`;
const FILE_TOOLS = ['Edit', 'Write'];
const fields = (input: unknown): Record<string, unknown> => (input !== null && typeof input === 'object' ? input as Record<string, unknown> : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** A patch that says it deletes or moves a file (OpenCode sends its patch as text). */
const PATCH_REMOVES = /^(\*\*\* Delete File:|\*\*\* Move to:|\+\+\+ \/dev\/null)/m;

/** A file card that does more than its button says: it deletes or moves a file (Codex `changes`, ACP `kind`), or asks for a new folder. */
export function moreThanAnEdit(tool: string, input: unknown): boolean {
  if (!FILE_TOOLS.includes(tool)) return false;
  const i = fields(input);
  const raw = fields(i.raw);
  return i.kind === 'delete' || i.kind === 'move' || i.grantRoot !== undefined
    || list(i.changes).some((c) => fields(c).kind === 'delete' || Boolean(fields(c).move_path))
    || ['patch', 'patchText', 'patch_text', 'diff', 'input'].some((k) => typeof raw[k] === 'string' && PATCH_REMOVES.test(raw[k]));
}

/** What a CLI shows when it names no command (Cursor puts the step's title there): it would cover every later unnamed one. */
const NO_COMMAND = /^\W*(shell|bash|sh|run|terminal|execute|command|tool)\W*$/i;

/** null = nothing to remember: a shell request that names no command would otherwise cover every later one. */
function kept(p: AlwaysAsk): Kept | null {
  const c = fields(p.input).command;
  const command = typeof c === 'string' && c !== '' ? c : null;
  if (p.tool === 'Bash' && (command === null || NO_COMMAND.test(command))) return null;
  if (p.tool === APPROVALS.planTool) return null;
  return { tool: p.tool, command: p.tool === 'Bash' ? command : null, ...(p.title === undefined ? {} : { title: p.title }) };
}

function read(store: AlwaysStore, sessionId: string): Kept[] {
  try {
    const v = JSON.parse(store.ledgerGet(KEY(sessionId)) ?? '[]') as unknown;
    return Array.isArray(v) ? v as Kept[] : [];
  } catch { return []; }
}

export function rememberAlways(store: AlwaysStore, sessionId: string, p: AlwaysAsk): void {
  const one = kept(p);
  if (one === null) return;
  const all = read(store, sessionId);
  const text = JSON.stringify(one);
  if (!all.some((x) => JSON.stringify(x) === text)) store.ledgerSet(KEY(sessionId), JSON.stringify([...all, one]));
}

export function alwaysAllowed(store: AlwaysStore, sessionId: string, cli: string, cwd: string, p: AlwaysAsk): boolean {
  const ask = kept(p);
  if (ask === null) return false;
  // A remembered edit never reaches outside the chat folder or into a sensitive file.
  if (FILE_TOOLS.includes(ask.tool) && (moreThanAnEdit(ask.tool, p.input) || !editsAutoAllowed(cwd, editedPaths(p.input)))) return false;
  const all = read(store, sessionId);
  if (cli === 'cursor') return all.some((x) => x.tool === ask.tool && x.command === ask.command && (ask.command !== null || x.title === ask.title));
  const memory = new AlwaysAllowMemory();
  for (const x of all) memory.remember(x.tool, x.command);
  return memory.allows(ask.tool, ask.command);
}

/** Every file the request names: the card's own fields, each patch change (and where it moves to), and what the CLI's raw input names. */
function editedPaths(input: unknown): string[] {
  const i = fields(input);
  const changes = list(i.changes).flatMap((c) => [fields(c).path, fields(c).move_path]);
  const named = [i.file_path, ...list(i.paths), ...changes].filter((x): x is string => typeof x === 'string' && x !== '');
  return [...named, ...editPathsOf({ rawInput: i.raw })];
}
