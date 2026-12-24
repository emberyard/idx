import { APP_MEMORY } from '#config';
import { useActions } from '../store/context';
import { Button } from '../ui';
import { Section, SettingRow } from './row';

/** ticket 1899: the way to the Memory page (it had an icon of its own in the sidebar foot). */
export function MemoryRow() {
  const actions = useActions();
  return (
    <Section name={APP_MEMORY.copy.pageTitle} title={APP_MEMORY.copy.pageTitle}>
      <SettingRow label={APP_MEMORY.copy.pageTitle} help={APP_MEMORY.copy.youHelp}>
        <Button size="sm" variant="secondary" data-testid="memory-open" onClick={() => actions.openMemory()}>{APP_MEMORY.copy.openPage}</Button>
      </SettingRow>
    </Section>
  );
}
