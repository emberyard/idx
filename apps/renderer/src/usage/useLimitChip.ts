import { USAGE_STRIP } from '#config';
import { limitChip, limitsRow } from '@idx/protocol/limit-table';
import { limitView } from '@idx/protocol/limit-view';
import { useMemo } from 'react';
import { accountRefusal, useAccountMeta } from '../accounts/meta';
import { capabilitiesOf } from '../accounts/capabilities';
import type { Profile } from '../host/rpc';
import { useNow } from '../lib/useNow';

/**
 * ticket 1562: what is left on the account this chat uses and the time to its reset ("35% left · 1d 13h"), for the message box. Undefined when the account
 * reports no plan figure (never 0, never a guess), when it is switched off or not on this Mac, or when the agent has no plan windows.
 */
export function useLimitChip(profile: Profile | undefined, model: string | null | undefined): { text: string; /** "5-hour 14% left", with no reset. */ words: string; /** The end of `words` without its window ("14% left"). */ figure: string; hover: string; low: boolean; reached: boolean; left: number; resetIn: string | undefined; resetDate: string | undefined; windowShort: string; windowId: string | undefined } | undefined {
  const usage = useAccountMeta((s) => (profile ? s.usage[profile.id] : undefined));
  const now = useNow(usage ? USAGE_STRIP.tickMs : 0);
  return useMemo(() => {
    if (accountRefusal(usage) !== undefined) return undefined; // ticket 1649: the CLI refused this account: no figure, never "100% left"
    if (!profile || profile.off === true || profile.available === false || capabilitiesOf(profile).usageStyle !== 'plan-windows') return undefined;
    const row = limitsRow(profile.label, limitView(usage, now, { model: model ?? null }), now);
    const chip = limitChip(row);
    return chip && row.left !== undefined ? { ...chip, words: row.words ?? '', figure: row.figure ?? '', low: row.low, reached: row.reached, left: row.left, resetIn: row.resetIn, resetDate: row.resetDate, windowShort: row.windowShort ?? row.window ?? '', windowId: row.windowId } : undefined;
  }, [profile, usage, now, model]);
}
