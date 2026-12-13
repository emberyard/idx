import { macOnlyOf } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { Profile, Session } from '@idx/protocol/schemas';

/** IDX-1592: the list line of a chat that cannot take a message from the phone ("Needs the Mac · terminal chat"), or undefined. The one phone-core rule, as on the web phone. */
export function macLineOf(session: Session | undefined, profiles: readonly Profile[]): string | undefined {
  const why = macOnlyOf(session, profiles);
  if (!why) return undefined;
  const M = PHONE_REMOTE.app.needsMac;
  return M.line(M.short[why.kind]);
}
