/**
 * IDX-1884: the one extra look a phone takes for a named chat that is not in its list (an archived one, or one from another Mac):
 * every chat, once per connection and `CHAT_LINK.lookupCacheMs`, shared by every chip. A failed look is `null`: unknown, never "missing".
 */
import { CHAT_LINK } from '@idx/protocol/config-chat-links';
import type { Session } from '@idx/protocol/schemas';

const looks = new WeakMap<object, { at: number; all: Promise<readonly Session[] | null> }>();

export function everyChatOn(connection: object, ask: () => Promise<Session[]>, now: number = Date.now()): Promise<readonly Session[] | null> {
  const hit = looks.get(connection);
  if (hit && now - hit.at < CHAT_LINK.lookupCacheMs) return hit.all;
  const all = ask().then((x) => x, () => null);
  looks.set(connection, { at: now, all });
  return all;
}
