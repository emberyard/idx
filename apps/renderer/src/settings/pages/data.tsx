import { PastChatsIndexRow } from '../RecallIndexRow';
import { ArchiveRules, ImportRows, RemovalSection, Storage, useDataPlan } from '../DataPrivacy';
import { BackupRetention, BackupsSection, useBackupStatus } from '../BackupsCard';
import { RecordedActivity } from '../RecordedActivity';
import { UsageSignals } from '../UsageSignals';
import { SearchIndexRow } from '../SearchIndexCard';
import { PlacedLabs } from '../LabsSettings';
import { AdvancedFold, Section, SettingRow, Sections } from '../row';
import { Button } from '../../ui';
import { useActions } from '../../store/context';
import { DATA_PAGE, PHONE_REMOTE } from '#config';

/**
 * Data (ticket 1165, L1): Backups · Archive rules · Search · Recorded activity · Import · Storage · Remove all data, then one closed Advanced fold
 * (Backup retention). Rebuilding the two indexes is Diagnostics ▸ Rebuild indexes.
 */
export function Data() {
  const plan = useDataPlan();
  const backups = useBackupStatus();
  const actions = useActions();
  return (
    <Sections>
      <BackupsSection status={backups} />
      <ArchiveRules />
      <PlacedLabs home="data" name="Kept chats" />
      <Section name={DATA_PAGE.copy.sections.search}>
        <SearchIndexRow />
        <PastChatsIndexRow />
      </Section>
      <RecordedActivity />
      <UsageSignals />
      {/* ticket 1362: phone access is on by default, so say once, honestly, what that shows on the local network, with the way off. */}
      <Section name="On the local network" heading={false}>
        <SettingRow label={PHONE_REMOTE.copy.visibleTitle} help={PHONE_REMOTE.copy.visibleShort} more={PHONE_REMOTE.copy.visibleOnNetwork} attrs={{ 'data-testid': 'data-phone-visible' }}>
          <Button size="sm" variant="secondary" onClick={() => actions.openSettings('phone')}>{PHONE_REMOTE.copy.section}</Button>
        </SettingRow>
      </Section>
      <ImportRows />
      <Storage plan={plan} />
      <RemovalSection plan={plan.data} />
      <AdvancedFold count={2}><BackupRetention status={backups} /></AdvancedFold>
    </Sections>
  );
}
