import { FlaskConical, Folder, MessageSquare } from 'lucide-react';
import type { Project } from '../host/rpc';
import { isQuickChat, isSandbox, SANDBOX_LABEL } from '../store/selectors';
import { Badge } from '../ui';
import { projectAccent } from '../lib/projectAccent';

/**
 * ticket 108/113: one glyph per kind of place, the same on every surface (strip tab, sidebar row, Home, browsers, ⌘K):
 * a folder project, a sandbox project ((the app owns its folder)) and a quick chat.
 */
export function PlaceIcon({ project, className }: { project: Pick<Project, 'kind' | 'quick'> & { id?: string } | undefined; className?: string }) {
  const Icon = isQuickChat(project) ? MessageSquare : isSandbox(project) ? FlaskConical : Folder;
  return <Icon aria-hidden data-kind={isQuickChat(project) ? 'quick' : project?.kind} className={className}
    // ticket 182: each project keeps one calm accent (from its id) everywhere its icon shows, so you know where you are.
    style={project?.id ? { color: projectAccent(project.id) } : undefined} />;
}

/** ticket 108: the "Sandbox" label a sandbox project carries in lists (a quick chat lives in its own section instead). */
export function SandboxBadge({ project }: { project: Pick<Project, 'kind' | 'quick'> | undefined }) {
  return isSandbox(project) && !isQuickChat(project) ? <span data-sandbox-badge><Badge>{SANDBOX_LABEL}</Badge></span> : null;
}
