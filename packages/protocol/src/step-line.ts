import { PHONE_REMOTE } from './config.js';
import { plainMcpStep } from './job-failure.js';

/** One tool step as one plain line, in the past ("Ran npm test") or the present ("Running npm test"). Shared by the phone and by the Mac, which sends the present line with a running chat. */
export const stepField = (input: unknown, ...keys: string[]): string | undefined => {
  if (typeof input !== 'object' || input === null) return undefined;
  for (const k of keys) {
    const v = (input as Record<string, unknown>)[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return undefined;
};
const base = (p: string): string => p.split('/').filter(Boolean).pop() ?? p;
const firstLine = (t: string, max = 80): string => {
  const line = t.split('\n')[0] ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}\u2026` : line;
};

function stepWhat(name: string, input: unknown): string | undefined {
  const path = stepField(input, 'file_path', 'notebook_path', 'path');
  return name === 'Bash' ? stepField(input, 'command')
    : name === 'Grep' || name === 'Glob' ? stepField(input, 'pattern')
      : name === 'WebFetch' ? stepField(input, 'url')
        : name === 'WebSearch' ? stepField(input, 'query')
          : name === 'Task' || name === 'Agent' ? stepField(input, 'description', 'prompt')
            : path ? base(path) : undefined;
}

const line = (verb: string | undefined, name: string, what: string | undefined): string => {
  if (!verb) return what ? `${name} ${firstLine(what)}` : name;
  return what ? `${verb} ${firstLine(what)}` : verb;
};

/** IDX-624: one plain line for a tool step ("Read app.ts", "Ran npm test"); the tool's own name when it is unknown. */
export function stepTitle(name: string, input: unknown): string {
  const mcp = plainMcpStep(name); // IDX-1627: an MCP tool is never shown by its id or its arguments
  if (mcp) return mcp;
  return line(PHONE_REMOTE.app.steps[name], name, stepWhat(name, input));
}

/** The same step while it runs, in present tense ("Running npm test"): a step that has not finished must not read as done. */
export function stepTitleNow(name: string, input: unknown): string {
  const mcp = plainMcpStep(name);
  if (mcp) return mcp;
  return line(PHONE_REMOTE.app.stepsNow[name] ?? PHONE_REMOTE.app.steps[name], name, stepWhat(name, input));
}
