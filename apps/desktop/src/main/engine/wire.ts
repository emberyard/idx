import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WIRE_FILE, parseWireShape, wireProblems, type WireShape } from '@idx/protocol/wire-fit';

/** IDX-1838: what a build's windows and engine exchange, read from its files (never by running them). */
export const appWireFile = (appPath: string): string => join(appPath, 'node_modules/@idx/protocol/dist', WIRE_FILE);
/** The same for a running engine: `entry` is its `…/node_modules/@idx/host/dist/main.js`. */
export const engineWireFile = (entry: string): string => join(entry, '../../../protocol/dist', WIRE_FILE);

const read = (file: string): WireShape | null => { try { return parseWireShape(readFileSync(file, 'utf8')); } catch { return null; } };

/** null = windows of the build at `clientFile` can use the engine at `engineFile`; else why not. A file that cannot be read is "no". */
export function wireRefusal(clientFile: string, engineFile: string): string | null {
  const client = read(clientFile);
  const engine = read(engineFile);
  if (!client || !engine) return `${client ? 'the engine' : 'the app'} build does not say what it speaks`;
  const problems = wireProblems(client, engine);
  return problems.length === 0 ? null : `${problems.length} difference(s): ${problems.slice(0, 3).join('; ')}`;
}
