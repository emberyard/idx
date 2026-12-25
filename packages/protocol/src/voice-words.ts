import { PRODUCT_NAME } from './config.js';
import { VOICE_NOTES } from './config-voice.js';
import type { Project } from './schemas/entities.js';

/**
 * Words a speech engine would not know: agent names, the app's name, then the person's project names, last opened first.
 * Project names only (no branch, chat title, sandbox or message text).
 */
export function voiceHints(projects: ReadonlyArray<Pick<Project, 'name' | 'kind' | 'archived' | 'lastOpenedAt'>>): string[] {
  const { max, maxWords, agents } = VOICE_NOTES.hints;
  const own = projects.filter((p) => p.kind === 'repo' && !p.archived)
    .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
    .map((p) => p.name.replace(/[-_\s]+/g, ' ').trim())
    .filter((n) => n !== '' && n.split(' ').length <= maxWords);
  const seen = new Map<string, string>();
  for (const w of [...agents, PRODUCT_NAME, ...own]) if (!seen.has(w.toLowerCase())) seen.set(w.toLowerCase(), w);
  return [...seen.values()].slice(0, max);
}
