import type { Project } from '../host/rpc';
import { useIdx } from '../store/context';
import type { IdxState } from '../store/store';
import { isQuickChat, selectActiveSessionId } from '../store/selectors';
import { useShell } from './AppShell';

/**
 * The project the header's crumb names: the project in front, in the chat view with a chat open (a new chat has none; it shows its project
 * in the strip over the message box), never an archived project or a chat with no project.
 */
export function crumbProjectOf(s: IdxState): Project | null {
  const p = s.activeProjectId ? s.projects[s.activeProjectId] : undefined;
  return p && !p.archived && !isQuickChat(p) && s.view === 'chat' && selectActiveSessionId(s) !== null ? p : null;
}

/** The project the header names right now: the crumb shows only beside the sidebar or its icon rail. Null = the header names no project. */
export function useHeaderCrumb(): Project | null {
  const { wide, rail } = useShell();
  const sidebarHere = useIdx((s) => wide && s.sidebarOpen) || rail;
  const crumb = useIdx(crumbProjectOf);
  return sidebarHere ? crumb : null;
}
