import { Folder, FolderOpen, MessageSquare } from 'lucide-react';
import type { Project } from '../host/rpc';
import { isQuickChat, isSandbox, SANDBOX_LABEL } from '../store/selectors';
import { Badge, Tooltip } from '../ui';
import { PROJECT_ACCENT } from '#config';
import { useProjectAccent } from '../lib/projectAccent';

/**
 * ticket 108/113: one glyph per kind of place, the same on every surface (strip tab, sidebar row, Home, browsers, ⌘K):
 * a folder for every project (ticket 1815: a sandbox is the same plain folder, no special mark) and a quick chat.
 */
export function PlaceIcon({ project, className, open = false }: { project: Pick<Project, 'kind' | 'quick'> & { id?: string } | undefined; className?: string; /** ticket 1757: a folder or sandbox project that is open in the list draws the open folder (the state, in the one icon of its row). */ open?: boolean }) {
  const Icon = isQuickChat(project) ? MessageSquare : open ? FolderOpen : Folder;
  const accent = useProjectAccent(project?.id);
  // ticket 424: one calm folder colour for every project (token `project-icon`); a colour only when the person picked one for this project.
  const icon = <Icon aria-hidden data-kind={isQuickChat(project) ? 'quick' : project?.kind} data-project-icon={accent ? '' : undefined} data-project-colour={accent?.slot ?? undefined} className={className}
    style={accent ? { color: accent.color } : undefined} />;
  // A chosen colour says what it is on hover, so it is never read as a status (statuses are shapes). ticket 1191: the kit tooltip sits on
  // the icon itself (no wrapper), so the icon's layout and the row's text stay untouched (an svg <title> would add words to every tab's text).
  return accent?.chosen && accent.name ? <Tooltip bare label={PROJECT_ACCENT.copy.iconTitle(accent.name)}>{icon}</Tooltip> : icon;
}

/** A project heading with no folder icon (the calmer sidebar) says a CHOSEN colour with a small dot; the default colour draws nothing. */
export function ProjectColourDot({ projectId }: { projectId: string }) {
  const accent = useProjectAccent(projectId);
  if (!accent?.chosen || !accent.name) return null;
  const label = PROJECT_ACCENT.copy.iconTitle(accent.name);
  return (
    <Tooltip bare label={label}>
      <span role="img" aria-label={label} data-testid="project-colour-dot" data-project-colour={accent.slot ?? undefined} className="inline-block size-dot-state shrink-0 rounded-full" style={{ backgroundColor: accent.color }} />
    </Tooltip>
  );
}

/** ticket 108: the "Sandbox" label a sandbox project carries in lists (a quick chat lives in its own section instead). */
export function SandboxBadge({ project }: { project: Pick<Project, 'kind' | 'quick'> | undefined }) {
  return isSandbox(project) && !isQuickChat(project) ? <span data-sandbox-badge><Badge>{SANDBOX_LABEL}</Badge></span> : null;
}
