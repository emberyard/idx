import { RENDERER } from '#config';
import type { Project } from '../host/rpc';

/** "site, idx +1": a window is named after its visible projects (the macOS Window-menu habit). */
export function windowLabel(projectIds: readonly string[], projects: Record<string, Project>, fallbackNumber: number): string {
  const names = projectIds.flatMap((id) => {
    const p = projects[id];
    return p && !p.archived ? [p.name] : [];
  });
  if (names.length === 0) return `Window ${fallbackNumber}`;
  const shown = names.slice(0, RENDERER.windowLabelNames).join(', ');
  const more = names.length - RENDERER.windowLabelNames;
  return more > 0 ? `${shown} +${more}` : shown;
}
