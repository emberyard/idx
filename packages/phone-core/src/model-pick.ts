import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { phoneModelChoices } from '@idx/protocol/phone-model';
import type { ModelInfo, Profile, Session } from '@idx/protocol/schemas';

/**
 * IDX-1689: the model of a started chat, from the phone. ONE function for the web app and the native app: whether to offer a picker at
 * all, and which rows. It mirrors the Mac's guard (`phoneModelRefusal`): not a terminal chat, not Antigravity, not a billed account, no billed
 * Cursor model, only the CLI's own list. The Mac still decides; a refusal it words itself is shown as written. Moving a chat to another
 * account is not offered from a phone.
 */
export type ModelPick =
  | { kind: 'text'; reason: string }
  | { kind: 'loading' }
  | { kind: 'menu'; rows: Array<{ id: string; label: string; selected: boolean }> };

type Facts = Pick<Session, 'kind' | 'profileId' | 'model' | 'handoff'>;

export function modelPickOf(
  session: Facts | null | undefined,
  profiles: readonly Pick<Profile, 'id' | 'metered' | 'kind'>[],
  list: { models: readonly ModelInfo[]; loading: boolean } | undefined,
  macSupports: boolean,
): ModelPick {
  const C = PHONE_NATIVE.chat.modelPick;
  if (!session) return { kind: 'text', reason: C.onMac };
  if (!macSupports) return { kind: 'text', reason: C.oldMac };
  const account = profiles.find((p) => p.id === session.profileId);
  if (session.handoff !== undefined || !(PHONE_REMOTE.kinds as readonly string[]).includes(session.kind) || account?.metered === true || String(account?.kind ?? '').startsWith('antigravity')) {
    return { kind: 'text', reason: C.onMac };
  }
  if (!list || list.loading) return { kind: 'loading' };
  const rows = phoneModelChoices(session.kind, list.models).map((m) => ({ id: m.value, label: m.displayName || m.value, selected: m.value === session.model }));
  return rows.length === 0 ? { kind: 'text', reason: C.none } : { kind: 'menu', rows };
}
