import { File, Paths } from 'expo-file-system';
import type { Connection, CoreState } from '@idx/phone-core';
import { needsYou, trimForSaving } from '@idx/phone-core';
import { PHONE_CONNECTION } from '@idx/protocol/config-phone-connection';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { Message, Session } from '@idx/protocol/schemas';
import { closeDrafts, flushDrafts, openDrafts } from './drafts';
import { closeHeld, openHeld } from './chat/attach';
import { forgetHost, type PairedHost } from './hosts';
import { cancelPhoneLoads } from './net';
import { adoptPhoneStore, closePhoneStore, deletePhoneStore, dropKept, fileSafe, listKept, markPhoneStore, openPhoneStore, openStoreOf, readKept, writeKept } from './phoneStore';
import { closeSender, openSender } from './sender';
import { resetData, setHome, setSavedChat, useApp } from './store';

/**
 * Round 2: the last lists the Mac sent, kept on this phone so a relaunch with the Mac asleep still shows them, marked with their
 * time (the Mac card says "Lists below are from 12:11"). Titles and states only, never messages or tokens. In the app's cache
 * folder (iOS may clear it; nothing depends on it), one file per paired Mac, removed with Forget this Mac.
 */
const VERSION = 1;
type Saved = { v: number; origin: string; at: number; v2: boolean; labs: CoreLabs } & Pick<CoreState, 'projects' | 'attention' | 'profiles' | 'snoozes'> & { sessions: Session[] };
type CoreLabs = Array<{ id: string; state: string; projects: string[] }> | null;

export const listCacheName = (origin: string): string => `idx-lists-${fileSafe(origin)}.json`;

const fileFor = (origin: string): File => new File(Paths.cache, listCacheName(origin));

/** Writes the lists held now, if they came from the Mac. A failure only means no saved copy. `at` = a later moment they are known to be true. */
export async function saveLists(origin: string, at?: number | null): Promise<void> {
  const s = useApp.getState();
  if (!s.homeLoaded || s.homeAt === null || s.conn === 'unpaired') return;
  const saved: Saved = { v: VERSION, origin, at: at ?? s.homeAt, v2: s.v2, labs: s.labs, projects: s.projects, attention: s.attention, profiles: s.profiles, snoozes: s.snoozes, sessions: Object.values(s.sessions) };
  try {
    await fileFor(origin).write(JSON.stringify(saved));
  } catch { /* nothing saved this time */ }
}

/** Shows the saved lists for this Mac until the Mac answers (only when nothing newer is on screen). Runs at once, so the first frame has them. */
export function restoreLists(origin: string): boolean {
  try {
    if (useApp.getState().homeLoaded) return false;
    const f = fileFor(origin);
    if (!f.exists) return false;
    const d = JSON.parse(f.textSync()) as Partial<Saved>;
    if (d.v !== VERSION || d.origin !== origin || typeof d.at !== 'number' || !Array.isArray(d.sessions) || !Array.isArray(d.projects)) return false;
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

/** Ticket 1899: opens what is kept for this Mac (typed text, waiting messages, saved chats). Called before the first screen draws. */
export function openKeptFor(origin: string, ids: readonly string[] = []): void {
  if (openStoreOf() === origin) return;
  flushDrafts(); // what was typed for another Mac goes into that Mac's folder first
  adoptPhoneStore(origin, ids);
  openPhoneStore(origin);
  openDrafts();
  openSender();
  openHeld();
}

/** What says two pairings are the same Mac: its own ids, never its address. */
export const macIdsOf = (h: PairedHost): string[] => [h.stepUp?.macId, h.link?.room, h.find?.id].filter((x): x is string => !!x);

/** First nothing writes any more, then what is in memory goes. */
function closeKept(): void {
  closePhoneStore();
  closeSender();
  closeDrafts();
  closeHeld();
}

/**
 * Ticket 1970: Pair again, after the Mac said this phone is not paired. The dead token and what the Mac sent leave the phone; text typed,
 * messages waiting and their pictures stay, and are back after pairing this Mac again. Only Forget this Mac, which asks first, deletes them.
 */
export async function pairAgain(origin: string): Promise<void> {
  const host = useApp.getState().hosts?.find((h) => h.origin === origin);
  cancelPhoneLoads();
  flushDrafts();
  if (host && openStoreOf() === origin) markPhoneStore(macIdsOf(host));
  const hosts = await forgetHost(origin);
  forgetMacText(origin);
  closeKept();
  resetData();
  useApp.setState({ hosts, conn: hosts.length ? 'offline' : 'unpaired' });
}

const CHATS = 'chats';
const chatFile = (id: string): string => `${CHATS}/${fileSafe(id)}.json`;
type SavedChat = { v: number; id: string; messages: Message[] };

/**
 * Ticket 1899: keeps the newest rows of a chat the Mac sent, so it opens with them next time, also with the Mac away. The chats opened
 * last are kept; an older one is deleted. A failure only means no saved copy. `origin` = the Mac the chat is on: nothing is written once
 * another Mac's folder is open, or the phone was unpaired.
 */
export function saveChat(id: string, origin: string | null): void {
  const { chats, conn } = useApp.getState();
  const chat = chats[id];
  if (!chat?.loaded || origin === null || openStoreOf() !== origin || conn === 'unpaired') return;
  const S = PHONE_CONNECTION.savedChats;
  keepRows(id, chat.messages);
}

function keepRows(id: string, messages: readonly Message[]): void {
  const S = PHONE_CONNECTION.savedChats;
  const saved: SavedChat = { v: VERSION, id, messages: trimForSaving(messages, S) };
  try {
    writeKept(chatFile(id), JSON.stringify(saved));
    for (const f of listKept(CHATS).slice(S.max)) dropKept(`${CHATS}/${f.name}`);
  } catch { /* nothing saved this time */ }
}

/**
 * Ticket 2013: the chats that wait on him, or finished and are not looked at, are saved although he has not opened them, so they can be read
 * with the Mac away. The same read as opening one; nothing is marked as seen. Only a chat whose copy is missing or older than its last news.
 */
export async function keepWaiting(conn: Pick<Connection, 'call'>, origin: string): Promise<void> {
  const s = useApp.getState();
  const done = s.attention.filter((a) => a.kind === 'done').sort((a, b) => b.since - a.since).map((a) => a.sessionId);
  const ids = [...new Set([...needsYou(s).map((r) => r.session.id), ...done])].filter((id) => s.sessions[id] && !s.chats[id]?.loaded).slice(0, PHONE_CONNECTION.savedChats.ahead);
  for (const id of ids) {
    if (useApp.getState().conn !== 'online' || openStoreOf() !== origin) return;
    const session = s.sessions[id]!;
    const had = listKept(CHATS).find((f) => f.name === chatFile(id).slice(CHATS.length + 1));
    if (had && had.at >= (session.lastActivityAt ?? session.lastEventAt)) continue;
    try {
      const { messages } = await conn.call('session.messages', { id, limit: PHONE_REMOTE.app.pageSize });
      if (useApp.getState().conn === 'unpaired' || openStoreOf() !== origin) return;
      keepRows(id, messages);
    } catch { return; /* the next news tries again */ }
  }
}

/** Puts the saved copy of a chat on the screen, only while the Mac has not sent it. Runs at once, so the first frame has it. */
export function restoreChat(id: string): void {
  if (useApp.getState().chats[id]?.loaded) return;
  try {
    const d = JSON.parse(readKept(chatFile(id)) ?? 'null') as Partial<SavedChat> | null;
    if (d?.v !== VERSION || d.id !== id || !Array.isArray(d.messages)) return;
    setSavedChat(id, d.messages.filter((m) => typeof m?.id === 'string' && typeof m.ts === 'number' && Array.isArray(m.parts)));
  } catch { /* a damaged copy reads as none */ }
}

/**
 * The Mac said this phone is no longer paired: what the Mac sent is deleted from the phone at once (saved chats and lists). What the person
 * typed and did not send stays until they pair again or forget the Mac, so a wrong answer on the way never costs them their words.
 */
export function forgetMacText(origin: string): void {
  forgetLists(origin);
  for (const f of listKept(CHATS)) dropKept(`${CHATS}/${f.name}`);
}

/** How long Forget this Mac waits for the Mac to answer before it clears the phone anyway. */
const FORGET_WAIT_MS = 3000;

/**
 * Forget this Mac on the phone: it first asks the Mac to remove this phone's own row (best effort, ticket 1819: a Mac that is off, far away or
 * too old does not stop the phone from forgetting), then clears its token, its saved lists and chats, text typed or waiting, and everything on screen, then back to pairing.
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
  // First nothing writes any more, then the files go: a late save must not bring typed text back.
  closeKept();
  deletePhoneStore(origin, hosts.length === 0);
  forgetLists(origin);
  resetData();
  useApp.setState({ hosts, conn: hosts.length ? 'offline' : 'unpaired' });
}
