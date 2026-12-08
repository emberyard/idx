import { CAPABILITIES_PAGE } from '@idx/protocol/config-default-on';
import { SETTINGS_LOOK, type SettingsLookItem } from '@idx/protocol/config-settings-look';
import { PERMISSIONS } from '#config';
import { type ReactNode, useId, useState } from 'react';
import { openReport } from '../obs/obs';
import { Button, FoldToggle } from '../ui';
import { RecentErrorsList, useDiagnosticsData, VersionsRows } from './Diagnostics';
import { CapabilityNotes } from './pages/capabilities';
import { PermissionsCenter } from './Permissions';
import { Section, SettingRow } from './row';

const C = SETTINGS_LOOK.copy;

/** A closed fold under a section: one row, opened by a click. Its body is not mounted while closed, so it reads nothing. */
function ExtraFold({ name, label, children }: { name: string; label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div data-look-fold={name} className="flex flex-col gap-7">
      <FoldToggle open={open} controls={id} data-look-fold-toggle={name} onToggle={() => setOpen(!open)} className="w-full text-left"><span>{label}</span></FoldToggle>
      {open ? <div id={id} className="flex flex-col gap-7">{children}</div> : null}
    </div>
  );
}

/** The facts load only when asked for (a click on Versions or Recent errors). */
function ReportBody({ which }: { which: 'versions' | 'errors' }) {
  const data = useDiagnosticsData();
  const d = data.data;
  if (!d) return <div className="px-4 py-3 type-meta text-muted-foreground">{data.status === 'error' ? C.reportNotLoaded : C.reportLoading}</div>;
  return which === 'versions' ? <VersionsRows d={d} /> : <RecentErrorsList d={d} onCleared={data.retry} />;
}

/**
 * ticket 1680: what Diagnostics showed that a person reads (versions, recent errors, missing Mac permissions) sits under Data and about > Report a
 * problem and Safety.
 */
export function ReportProblem() {
  return (
    <Section name={C.reportTitle}>
      <SettingRow label={C.reportTitle} help={C.reportHelp}>
        <Button size="sm" variant="secondary" data-testid="report-problem" onClick={openReport}>{C.reportButton}</Button>
      </SettingRow>
    </Section>
  );
}

/** ticket 1680: versions and recent errors, under Advanced on the About page. */
export function ReportDetails() {
  const [versions, setVersions] = useState(false);
  const [errors, setErrors] = useState(false);
  return (
    <Section name={C.reportTitle} heading={false}>
      <SettingRow label={C.versionsFold}>
        <Button size="sm" variant="quiet" aria-expanded={versions} data-testid="report-versions" onClick={() => setVersions(!versions)}>{versions ? C.hide : C.show}</Button>
      </SettingRow>
      {versions ? <ReportBody which="versions" /> : null}
      <SettingRow label={C.errorsFold}>
        <Button size="sm" variant="quiet" aria-expanded={errors} data-testid="report-errors" onClick={() => setErrors(!errors)}>{errors ? C.hide : C.show}</Button>
      </SettingRow>
      {errors ? <ReportBody which="errors" /> : null}
    </Section>
  );
}

/** The pieces a section draws after its stored pages: what moved out of Diagnostics, and rows with no switch of their own. */
export function LookExtras({ spec }: { spec: SettingsLookItem }) {
  const notes = 'notes' in spec ? spec.notes : undefined;
  const extras: readonly string[] = 'extras' in spec ? spec.extras : [];
  return (
    <>
      {extras.includes('report') ? <ReportProblem /> : null}
      {extras.includes('macPermissions') ? <ExtraFold name="mac-permissions" label={C.macPermissionsFold}><Section name={PERMISSIONS.section} bare><PermissionsCenter guard={false} /></Section></ExtraFold> : null}
      {notes && notes.length > 0 ? <ExtraFold name="always-on" label={CAPABILITIES_PAGE.notesSection}><CapabilityNotes ids={notes} /></ExtraFold> : null}
    </>
  );
}
