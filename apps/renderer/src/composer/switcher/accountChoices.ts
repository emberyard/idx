import type { Profile } from '../../host/rpc';
import { siblingsOf } from '../../accounts/shortName';
import { pickerProfiles } from './switcherModel';

/**
 * ticket 1573: the account control and the model chip must agree on one question: does the agent of this chat have more than one account
 * to choose from? Yes: the account control shows (with the figure for what is left); no: it is hidden and the model chip keeps the figure,
 * so the figure shows once and is never lost.
 */
export function accountControlShown(profiles: readonly Profile[], current: Profile | undefined): boolean {
  if (!current) return false;
  const shown = pickerProfiles(profiles, current.id).shown.filter((p) => p.off !== true);
  return siblingsOf(current, shown).length > 1;
}

/** A local source (an account that runs on this Mac): its own group "On this Mac" in the account control. */
export const isLocalAccount = (p: Pick<Profile, 'config'>): boolean => p.config?.endpointMode === 'local';
