import type { PhoneConnection } from './net';

/**
 * Ticket 1899: the one connection the app has right now, for code that outlives a screen (the sender, a chat's load). Set by App.tsx.
 */
let conn: PhoneConnection | null = null;
const wakes = new Set<() => void>();

export const liveConnection = (): PhoneConnection | null => conn;
export function setLiveConnection(next: PhoneConnection | null): void { conn = next; }

/** The app came back to the front and the same socket is still good: what the screens show is read again. (A new socket calls `onOnline`.) */
export function onWake(l: () => void): () => void {
  wakes.add(l);
  return () => { wakes.delete(l); };
}
export function emitWake(): void { for (const l of [...wakes]) l(); }
