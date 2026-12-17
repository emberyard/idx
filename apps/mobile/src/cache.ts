import { File, Paths } from 'expo-file-system';
import type { Connection, CoreState } from '@idx/phone-core';
import type { Session } from '@idx/protocol/schemas';
import { forgetHost } from './hosts';
import { cancelPhoneLoads } from './net';
import { resetData, setHome, useApp } from './store';

/**
 * Round 2: the last lists the Mac sent, kept on this phone so a relaunch with the Mac asleep still shows them, marked with their
 * time (the Mac card says "Lists below are from 12:11"). Titles and states only, never messages or tokens. In the app's cache
 * folder (iOS may clear it; nothing depends on it), one file per paired Mac, removed with Forget this Mac.
 */
const VERSION = 1;
type Saved = { v: number; origin: string; at: number; v2: boolean; labs: CoreLabs } & Pick<CoreState, 'projects' | 'attention' | 'profiles' | 'snoozes'> & { sessions: Session[] };
type CoreLabs = Array<{ id: string; state: string; projects: string[] }> | null;

/** Cache names are case-insensitive on iOS, and `-` would otherwise collide with `.`. Every other character is hex. */
export function listCacheName(origin: string): string {
  const body = [...origin].map((ch) => (/[a-z0-9]/.test(ch) ? ch : `_${ch.charCodeAt(0).toString(16)}`)).join('');
  return `idx-lists-${body}.json`;
}

const fileFor = (origin: string): File => new File(Paths.cache, listCacheName(origin));

/** Writes the lists held now, if they came from the Mac. A failure only means no saved copy. */
export async function saveLists(origin: string): Promise<void> {
  const s = useApp.getState();
  if (!s.homeLoaded || s.homeAt === null) return;
  const saved: Saved = { v: VERSION, origin, at: s.homeAt, v2: s.v2, labs: s.labs, projects: s.projects, attention: s.attention, profiles: s.profiles, snoozes: s.snoozes, sessions: Object.values(s.sessions) };
  try {
    await fileFor(origin).write(JSON.stringify(saved));
  } catch { /* nothing saved this time */ }
}

/** Shows the saved lists for this Mac until the Mac answers (only when nothing newer is on screen). */
export async function restoreLists(origin: string): Promise<boolean> {
  try {
    const f = fileFor(origin);
    if (!f.exists) return false;
    const d = JSON.parse(await f.text()) as Partial<Saved>;
    if (d.v !== VERSION || d.origin !== origin || typeof d.at !== 'number' || !Array.isArray(d.sessions) || !Array.isArray(d.projects)) return false;
    if (useApp.getState().homeLoaded) return false;
    setHome({ projects: d.projects, attention: d.attention ?? [], profiles: d.profiles ?? [], snoozes: d.snoozes ?? [], sessions: d.sessions }, d.at);
    useApp.setState({ v2: !!d.v2, labs: d.labs ?? null });
    return true;
  } catch {
    return false;
  }
}

export function forgetLists(origin: string): void {
  try {
    const f = fileFor(origin);
    if (f.exists) f.delete();
  } catch { /* already gone */ }
}

/** How long Forget this Mac waits for the Mac to answer before it clears the phone anyway. */
const FORGET_WAIT_MS = 3000;

/**
 * Forget this Mac on the phone: it first asks the Mac to remove this phone's own row (best effort, ticket 1819: a Mac that is off, far away or
 * too old does not stop the phone from forgetting), then clears its token, its saved lists and everything on screen, then back to pairing.
 */
export async function unpairMac(origin: string, conn?: Pick<Connection, 'call'> | null): Promise<void> {
  if (conn && useApp.getState().conn === 'online' && useApp.getState().compat?.features.has('phone.forgetSelf')) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      conn.call('phone.forgetSelf', { deviceId: 'self' }).then(() => undefined, () => undefined),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, FORGET_WAIT_MS); }),
    ]);
    if (timer) clearTimeout(timer);
  }
  cancelPhoneLoads();
  const hosts = await forgetHost(origin);
  forgetLists(origin);
  resetData();
  useApp.setState({ hosts, conn: hosts.length ? 'offline' : 'unpaired' });
}
