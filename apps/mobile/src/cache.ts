import { File, Paths } from 'expo-file-system';
import type { CoreState } from '@idx/phone-core';
import type { Session } from '@idx/protocol/schemas';
import { forgetHost } from './hosts';
import { resetData, setHome, useApp } from './store';

/**
 * Round 2: the last lists the Mac sent, kept on this phone so a relaunch with the Mac asleep still shows them, marked with their
 * time (the Mac card says "Lists below are from 12:11"). Titles and states only, never messages or tokens. In the app's cache
 * folder (iOS may clear it; nothing depends on it), one file per paired Mac, removed with Forget this Mac.
 */
const VERSION = 2;
type Saved = { v: number; origin: string; at: number; v2: boolean; labs: CoreLabs } & Pick<CoreState, 'projects' | 'attention' | 'profiles' | 'snoozes'> & { sessions: Session[] };
type CoreLabs = Array<{ id: string; state: string; projects: string[] }> | null;

const fileFor = (origin: string): File => new File(Paths.cache, `idx-lists-${origin.replace(/[^a-z0-9]+/gi, '-')}.json`);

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
    const sessions = d.sessions.filter((s): s is Session => !!s && typeof s === 'object' && typeof (s as Session).id === 'string' && (s as Session).id.length > 0);
    const projects = d.projects.filter((p) => !!p && typeof p === 'object' && typeof (p as { id?: unknown }).id === 'string');
    if ((d.sessions.length > 0 && sessions.length === 0) || (d.projects.length > 0 && projects.length === 0)) return false;
    const ids = new Set(sessions.map((s) => s.id));
    const attention = (d.attention ?? []).filter((a) => !!a && typeof a === 'object' && typeof (a as { sessionId?: unknown }).sessionId === 'string' && ids.has((a as { sessionId: string }).sessionId) && typeof (a as { kind?: unknown }).kind === 'string');
    setHome({ projects, attention, profiles: d.profiles ?? [], snoozes: d.snoozes ?? [], sessions }, d.at);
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

/** Forget this Mac on the phone: its token, its saved lists and everything on screen, then back to pairing. */
export async function unpairMac(origin: string): Promise<void> {
  const hosts = await forgetHost(origin);
  forgetLists(origin);
  resetData();
  useApp.setState({ hosts, conn: hosts.length ? 'offline' : 'unpaired' });
}
