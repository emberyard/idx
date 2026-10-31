import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { Tab } from '../store';
import { EmptyState, LargeHeader, Screen } from '../ui';

/** Placeholder for a tab whose screen lands in the next change (Projects, Search). Behind the same switch, so nobody sees it by default. */
export function ComingSoon({ tab }: { tab: Tab }) {
  const label = PHONE_V2.tabs.find((t) => t.id === tab)?.label ?? tab;
  return (
    <Screen testID={`screen-${tab}`} edges={['top', 'left', 'right']}>
      <LargeHeader title={label} />
      <EmptyState title={PHONE_V2.copy.soon} testID={`${tab}-soon`} />
    </Screen>
  );
}
