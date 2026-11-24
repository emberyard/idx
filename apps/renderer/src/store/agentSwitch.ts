import { SWITCHABLE_AGENTS } from '#config';
import type { HostClient } from '../host/rpc';
import { usePrefs } from '../theme/prefs';

type Agent = (typeof SWITCHABLE_AGENTS)[number];

/**
 * Ticket 1387 (owner: "I had Grok which I disabled"): the model picker's old Hide list for a built-in agent becomes that agent's off
 * switch, once. An agent hidden there counts as off; it leaves the Hide list so the two never disagree. Returns the agents moved.
 */
export async function migratePickerHidden(client: HostClient): Promise<string[]> {
  const s = await client.call('settings.get', {});
  if (s.agentsOffMigrated === true) return [];
  const hidden = usePrefs.getState().pickerHidden;
  const moved = hidden.filter((k): k is Agent => (SWITCHABLE_AGENTS as readonly string[]).includes(k));
  const agentsOff = [...new Set([...(s.agentsOff ?? []), ...moved])];
  await client.call('settings.set', { agentsOff, agentsOffMigrated: true });
  if (moved.length > 0) usePrefs.getState().update({ pickerHidden: hidden.filter((k) => !moved.includes(k as Agent)) });
  return moved;
}

