import type { ChatLinks } from './ChatLinks';

/*
 * ticket 541: the ChatLinks of each project's transcript, so a key (⌥⌘R, bound in ChatView above the transcript) can reach what the
 * transcript's provider knows (the project folder, the way to a terminal). The provider registers while it is mounted.
 */
const byProject = new Map<string, ChatLinks>();
export const registerLinks = (projectId: string, links: ChatLinks): (() => void) => {
  byProject.set(projectId, links);
  return () => { if (byProject.get(projectId) === links) byProject.delete(projectId); };
};
export const linksFor = (projectId: string | null): ChatLinks | null => (projectId ? byProject.get(projectId) ?? null : null);
