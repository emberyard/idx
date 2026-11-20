import { PHONE_REMOTE } from '@idx/protocol/config';

const field = (input: unknown, ...keys: string[]): string | undefined => {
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
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

function stepWhat(name: string, input: unknown): string | undefined {
  const path = field(input, 'file_path', 'notebook_path', 'path');
  return name === 'Bash' ? field(input, 'command')
    : name === 'Grep' || name === 'Glob' ? field(input, 'pattern')
      : name === 'WebFetch' ? field(input, 'url')
        : name === 'WebSearch' ? field(input, 'query')
          : name === 'Task' || name === 'Agent' ? field(input, 'description', 'prompt')
            : path ? base(path) : undefined;
}

const line = (verb: string | undefined, name: string, what: string | undefined): string => {
  if (!verb) return what ? `${name} ${firstLine(what)}` : name;
  return what ? `${verb} ${firstLine(what)}` : verb;
};

/** IDX-624: one plain line for a tool step ("Read app.ts", "Ran npm test"); the tool's own name when it is unknown. */
export function stepTitle(name: string, input: unknown): string {
  return line(PHONE_REMOTE.app.steps[name], name, stepWhat(name, input));
}

/** The same step while it runs, in present tense ("Running npm test"): a step that has not finished must not read as done. */
export function stepTitleNow(name: string, input: unknown): string {
  return line(PHONE_REMOTE.app.stepsNow[name] ?? PHONE_REMOTE.app.steps[name], name, stepWhat(name, input));
}

/** The text a permission card shows under its title: the command, file or URL it asks about. */
export function requestDetail(input: unknown): string | undefined {
  return field(input, 'command', 'file_path', 'path', 'url', 'pattern', 'query');
}

export interface Question { question: string; header?: string; multiSelect: boolean; options: Array<{ label: string; description?: string }> }

/** AskUserQuestion's questions (the same shape the desktop card reads). */
export function questionsOf(input: unknown): Question[] {
  const qs = typeof input === 'object' && input !== null ? (input as { questions?: unknown }).questions : undefined;
  if (!Array.isArray(qs)) return [];
  return qs.flatMap((q): Question[] => {
    if (typeof q !== 'object' || q === null) return [];
    const r = q as Record<string, unknown>;
    if (typeof r.question !== 'string') return [];
    const options = Array.isArray(r.options)
      ? r.options.flatMap((o) => (typeof o === 'object' && o !== null && typeof (o as { label?: unknown }).label === 'string'
        ? [{ label: (o as { label: string }).label, ...(typeof (o as { description?: unknown }).description === 'string' ? { description: (o as { description: string }).description } : {}) }]
        : []))
      : [];
    return [{ question: r.question, ...(typeof r.header === 'string' ? { header: r.header } : {}), multiSelect: r.multiSelect === true, options }];
  });
}
