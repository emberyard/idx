/**
 * ticket 755: Bypass is the composer chip only. The project tab used to repeat it as a shield (ticket 656). The mode is still
 * on the composer and in Settings. `projectId` stays so the strip can keep one call site.
 */
export function TabModeMark({ projectId: _projectId }: { projectId: string }) {
  return null;
}
