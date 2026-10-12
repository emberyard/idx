import type { AppWindow, View } from '@idx/protocol/schemas';

/**
 * Polish A: the chats a restored launch puts on screen, in window order: each project window's chat in front (its
 * active project's `layout.activeSessionByProject` entry), then every popped-out chat. Eager resume starts these
 * first so the chat you look at after a relaunch is the first one ready to take a prompt.
 */
export function visibleSessionIds(windows: readonly AppWindow[], views: readonly View[]): string[] {
  const out: string[] = [];
  const add = (id: unknown) => { if (typeof id === 'string' && id && !out.includes(id)) out.push(id); };
  for (const w of windows) {
    if (w.kind === 'view' || w.activeProjectId === null || w.projectIds.length === 0) continue;
    const map = w.layout.activeSessionByProject;
    add(map?.[w.activeProjectId]);
  }
  for (const v of views) if (v.kind === 'session') add(v.ref.sessionId);
  return out;
}
