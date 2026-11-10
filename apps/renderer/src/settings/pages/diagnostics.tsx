import { PERMISSIONS } from '#config';
import { Diagnostics as DiagnosticsBody } from '../Diagnostics';
import { PermissionsCenter } from '../Permissions';
import { Section, Sections } from '../row';

/** Diagnostics (ticket 1165, L0): today's page plus Mac permissions (it was on Trust; the AppleScript switch stayed there). Lane L2 drops the time and usage cards. */
export function Diagnostics() {
  return (
    <Sections>
      <DiagnosticsBody />
      <Section name={PERMISSIONS.section} bare><PermissionsCenter guard={false} /></Section>
    </Sections>
  );
}
