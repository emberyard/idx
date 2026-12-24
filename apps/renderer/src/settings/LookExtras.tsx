import { SETTINGS_LOOK } from '@idx/protocol/config-settings-look';
import { useState } from 'react';
import { openReport } from '../obs/obs';
import { Button } from '../ui';
import { RecentErrorsList, useDiagnosticsData, VersionsRows } from './Diagnostics';
import { Section, SettingRow } from './row';

const C = SETTINGS_LOOK.copy;

/** The facts load only when asked for (a click on Versions or Recent errors). */
function ReportBody({ which }: { which: 'versions' | 'errors' }) {
  const data = useDiagnosticsData();
  const d = data.data;
  if (!d) return <div className="px-4 py-3 type-meta text-muted-foreground">{data.status === 'error' ? C.reportNotLoaded : C.reportLoading}</div>;
  return which === 'versions' ? <VersionsRows d={d} /> : <RecentErrorsList d={d} onCleared={data.retry} />;
}

/** ticket 1680: what Diagnostics showed that a person reads (versions, recent errors) sits with About. */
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
