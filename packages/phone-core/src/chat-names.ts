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

/**
 * Ticket 2001: a one-line chat row shows only its title. Rows that share one take the least that tells them apart: the project, and the age
 * too when the project is the same. A title that stands alone takes nothing (no entry).
 */
export function tellApart(rows: readonly { id: string; title: string; place: string; age: string }[]): ReadonlyMap<string, string> {
  const title = (row: { title: string }): string => row.title.trim().toLowerCase();
  // Counted once: the list is read again on every key typed in search.
  const titles = new Map<string, number>();
  const places = new Map<string, number>();
  const count = (m: Map<string, number>, key: string): void => { m.set(key, (m.get(key) ?? 0) + 1); };
  const inPlace = (row: { title: string; place: string }): string => JSON.stringify([title(row), row.place]);
  for (const row of rows) { count(titles, title(row)); count(places, inPlace(row)); }
  const out = new Map<string, string>();
  for (const row of rows) {
    if (titles.get(title(row)) === 1) continue;
    out.set(row.id, places.get(inPlace(row))! > 1 ? `${row.place} \u00b7 ${row.age}` : row.place);
  }
  return out;
}
