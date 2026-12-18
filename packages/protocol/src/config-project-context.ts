/**
 * IDX-1836: where a chat is. Every chat is told, once and hidden, which project it works in and that other projects exist.
 * Nothing is restricted: this is only a plain sentence, handed through the same channels as the Working rules
 * (Claude: the appended system prompt; the other CLIs: the context of the first message). Words only here.
 */
export const PROJECT_CONTEXT = {
  copy: {
    where: (name: string, path: string): string => `You are working in the project "${name}" at ${path}.`,
    sandbox: 'This is a scratch sandbox folder, separate from the person\'s other projects.',
    others: 'Other projects exist on this computer; only look at or touch them when the person asks.',
    /** Added to the descriptions of the app tools that can read across projects. */
    toolScope: 'In a chat this defaults to its own project; use allProjects or a projectId only when the person asks about other projects.',
    allProjects: 'Cover every project, not only this chat\'s own. Only when the person asks about other projects.',
  },
} as const;

/** The one hidden line a chat is handed about where it is. Pure. */
export function projectContextLine(p: { name: string; path: string; kind?: string | undefined }): string {
  const c = PROJECT_CONTEXT.copy;
  return [c.where(p.name, p.path), p.kind === 'sandbox' ? c.sandbox : '', c.others].filter((s) => s !== '').join(' ');
}
