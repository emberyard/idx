import { MASTER_CHAT } from '@idx/protocol/config-master';
import { Tooltip } from '../ui';

const C = MASTER_CHAT.master.copy;

/**
 * ticket 1611 / ticket 1613: the quiet "N open" figure of the CEO and Team Lead rows. One component, so both rows say the same thing: the number is the
 * host's `work.counts` (never counted here), the hover text names its scope, and the word "open" drops out when the sidebar is narrow (a bare
 * number, never a cut word). The sidebar is the `@container`.
 */
export function OpenCount({ n, scope }: { n: number; scope: 'all' | 'project' }) {
  const words = C.openCountScope[scope](n);
  return (
    <Tooltip bare label={words}>
      <span data-master-open={n} data-open-scope={scope} aria-label={words} className="shrink-0 whitespace-nowrap text-xs tabular-nums text-sidebar-subtle-foreground">
        {n}<span data-open-word className="@max-sidebar-narrow:hidden">{` ${C.openWord}`}</span>
      </span>
    </Tooltip>
  );
}
