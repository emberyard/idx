import { PastChatsIndexRow } from '../RecallIndexRow';
import { ArchiveRules, ImportRows, RemovalSection, SpaceUsed, Storage, useDataPlan } from '../DataPrivacy';
import { BackupRetention, BackupsSection, useBackupStatus } from '../BackupsCard';
import { HideStoredSection } from '../HideStoredPasswords';
import { LedgerRows, RecordedActivity } from '../RecordedActivity';
import { UsageSignals, UsageSignalsSee } from '../UsageSignals';
import { SearchIndexRow } from '../SearchIndexCard';
import { PlacedLabs } from '../LabsSettings';
import { AdvancedFold, Section, SettingRow, Sections } from '../row';
import { Button } from '../../ui';
import { useActions } from '../../store/context';
import { DATA_PAGE, PHONE_REMOTE } from '#config';

/**
 * Data: in view are Back up now, the space used by part, the record switch, the anonymous counts switch and Remove all data. Archive rules, search, hiding passwords in stored
 * chats, ledger size and deletes, Yantra import, storage, the local-network line and backup retention sit behind More settings.
 */
export function Data() {
  const plan = useDataPlan();
  const backups = useBackupStatus();
  const actions = useActions();
  return (
    <Sections>
      <BackupsSection status={backups} />
      <SpaceUsed plan={plan} />
      <RecordedActivity />
      <UsageSignals />
      <RemovalSection plan={plan.data} />
      <AdvancedFold>
        <ArchiveRules />
        <PlacedLabs home="data" name="Kept chats" />
        <Section name={DATA_PAGE.copy.sections.search}>
          <SearchIndexRow />
          <PastChatsIndexRow />
        </Section>
        <HideStoredSection />
        <LedgerRows />
        <UsageSignalsSee />
        {/* ticket 1362: phone access is on by default, so say once, honestly, what that shows on the local network, with the way off. */}
        <Section name="On the local network" heading={false}>
          <SettingRow label={PHONE_REMOTE.copy.visibleTitle} help={PHONE_REMOTE.copy.visibleShort} more={PHONE_REMOTE.copy.visibleOnNetwork} attrs={{ 'data-testid': 'data-phone-visible' }}>
            <Button size="sm" variant="secondary" onClick={() => actions.openSettings('phone')}>{PHONE_REMOTE.copy.section}</Button>
          </SettingRow>
        </Section>
        <ImportRows />
        <Storage plan={plan} />
        <BackupRetention status={backups} />
      </AdvancedFold>
    </Sections>
  );
}
