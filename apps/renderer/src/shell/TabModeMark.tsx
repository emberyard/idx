import { permissionModeInfo, TAB_MODE_MARK } from '#config';
import { ShieldAlert } from 'lucide-react';
import { modeBadge } from '../sidebar/rowDetail';
import { modeForProject } from '../store/modes';
import { usePrefs } from '../theme/prefs';

/**
 * ticket 656: the sidebar's Bypass badge (ticket 382 `modeBadge`, shown where a project's mode differs from New chat's) as its risk shape on
 * the project tab: the same ShieldAlert, only for a mode that runs tools unasked. A mode marker, not attention: muted ink, no count,
 * no motion, never the Needs-you amber or the danger red; the words are the hover text and the accessible name.
 */
export function TabModeMark({ projectId }: { projectId: string }) {
  // Two primitive ids, never the badge object (a selector returning a new object each call loops; ticket 408).
  const projectMode = usePrefs(() => modeForProject(projectId));
  const newChatMode = usePrefs(() => modeForProject(null));
  const badge = modeBadge(projectMode, newChatMode);
  if (!badge?.danger) return null;
  const info = permissionModeInfo(projectMode);
  const hint = TAB_MODE_MARK.hint(info.label, info.description);
  return (
    <span role="img" aria-label={hint} title={hint} data-tab-mode={projectMode} className="inline-flex shrink-0 items-center text-muted-foreground">
      <ShieldAlert aria-hidden className="size-icon-status" />
    </span>
  );
}
