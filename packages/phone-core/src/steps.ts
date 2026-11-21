import { stepField, stepTitle, stepTitleNow } from '@idx/protocol/step-line';

const field = stepField;

export { stepTitle, stepTitleNow };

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
