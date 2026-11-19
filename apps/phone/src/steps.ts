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

/** IDX-624: one plain line for a tool step ("Read app.ts", "Ran npm test"); the tool's own name when it is unknown. */
export function stepTitle(name: string, input: unknown): string {
  const verb = PHONE_REMOTE.app.steps[name];
  const path = field(input, 'file_path', 'notebook_path', 'path');
  const what =
    name === 'Bash' ? field(input, 'command')
      : name === 'Grep' || name === 'Glob' ? field(input, 'pattern')
        : name === 'WebFetch' ? field(input, 'url')
          : name === 'WebSearch' ? field(input, 'query')
            : name === 'Task' || name === 'Agent' ? field(input, 'description', 'prompt')
              : path ? base(path) : undefined;
  if (!verb) return what ? `${name} ${firstLine(what)}` : name;
  return what ? `${verb} ${firstLine(what)}` : verb;
}

/** Present tense while that step is still running ("Editing Hero.tsx"). Finished steps stay in the past. */
const NOW: Readonly<Record<string, string>> = {
  Bash: 'Working on', Read: 'Reading', Edit: 'Editing', MultiEdit: 'Editing', Write: 'Writing', NotebookEdit: 'Editing',
  Grep: 'Searching for', Glob: 'Listing', WebFetch: 'Opening', WebSearch: 'Searching the web for',
  Task: 'Starting', Agent: 'Starting', TodoWrite: 'Updating the to-do list', ExitPlanMode: 'Proposing a plan',
};

export function stepTitleNow(name: string, input: unknown): string {
  const verb = NOW[name];
  const path = field(input, 'file_path', 'notebook_path', 'path');
  const what =
    name === 'Bash' ? field(input, 'command')
      : name === 'Grep' || name === 'Glob' ? field(input, 'pattern')
        : name === 'WebFetch' ? field(input, 'url')
          : name === 'WebSearch' ? field(input, 'query')
            : name === 'Task' || name === 'Agent' ? field(input, 'description', 'prompt')
              : path ? base(path) : undefined;
  if (!verb) return stepTitle(name, input);
  return what ? `${verb} ${firstLine(what)}` : verb;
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
