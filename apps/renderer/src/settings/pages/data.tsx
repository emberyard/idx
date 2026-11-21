import { PastChatsIndexRow } from '../RecallIndexRow';
import { ArchiveRules, ImportRows, RemovalSection, Storage, useDataPlan } from '../DataPrivacy';
import { BackupRetention, BackupsSection, useBackupStatus } from '../BackupsCard';
import { RecordedActivity } from '../RecordedActivity';
import { SearchIndexRow } from '../SearchIndexCard';
import { PlacedLabs } from '../LabsSettings';
import { AdvancedFold, Section, Sections } from '../row';
import { DATA_PAGE } from '#config';

/**
 * Data (ticket 1165, L1): Backups · Archive rules · Search · Recorded activity · Import · Storage · Remove all data, then one closed Advanced fold
 * (Backup retention). Rebuilding the two indexes is Diagnostics ▸ Rebuild indexes.
 */
export function Data() {
  const plan = useDataPlan();
  const backups = useBackupStatus();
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
      <ImportRows />
      <Storage plan={plan} />
      <RemovalSection plan={plan.data} />
      <AdvancedFold count={2}><BackupRetention status={backups} /></AdvancedFold>
    </Sections>
  );
}
