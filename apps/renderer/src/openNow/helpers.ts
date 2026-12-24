import { CLOSE_MANY } from '#config';
import { type BrowserTab, type DevServer, preload } from '../host/preload';
import type { HostClient } from '../host/rpc';
import { labs } from '../store/labs';
import { useCloseMany } from './state';

/*
 * ticket 598 (3): pages the app itself opened in the Browser panel on behalf of a chat (a sent HTML file, a report, a link the chat showed)
 * are remembered here, in memory only, per chat. When the chat is put away they close with it (Labs ▸ Close helper pages with their
 * chat). A tab the person opened, or one that was already open (the app reused it), is never recorded, so never closed.
 */

interface Helper { projectId: string; tabId: string; url: string }
const byChat = new Map<string, Helper[]>();

/** The tabs a project's Browser panel has right now (its first state answer). Empty when nothing answers. */
function openTabs(projectId: string): Promise<BrowserTab[]> {
  return new Promise((resolve) => {
    let off: (() => void) | null = null;
    let done = false;
    const finish = (tabs: BrowserTab[]) => { if (done) return; done = true; window.setTimeout(() => off?.(), 0); resolve(tabs); };
    try {
      off = preload().browser.onState(projectId, (s) => finish(s.tabs));
    } catch { finish([]); return; }
    window.setTimeout(() => finish([]), CLOSE_MANY.stateWaitMs);
  });
}

export const openTabIds = (projectId: string): Promise<Set<string>> => openTabs(projectId).then((tabs) => new Set(tabs.map((t) => t.id)));

/** How many of these terminals run a command now (asked of the host; an unreadable one counts as idle). */
export async function runningTerminals(client: Pick<HostClient, 'call'>, ids: readonly string[]): Promise<number> {
  const answers = await Promise.all(ids.map((terminalId) => client.call('terminal.foreground', { terminalId }).then((r) => !!r?.command, () => false)));
  return answers.filter(Boolean).length;
}

/**
 * The project's dev servers as of now. Asking makes main scan again when its list is old, and it only says so when the list
 * changed: so wait for that word, at most a set time, then read the list.
 */
async function freshServers(projectId: string): Promise<DevServer[]> {
  const browser = preload().browser;
  let off: (() => void) | undefined;
  let done: () => void = () => undefined;
  const changed = new Promise<void>((resolve) => { done = resolve; });
  try {
    off = browser.onDevServers(projectId, () => done());
    await browser.devServers(projectId);
    const timer = window.setTimeout(done, CLOSE_MANY.serverScanWaitMs);
    await changed;
    window.clearTimeout(timer);
    return await browser.devServers(projectId);
  } catch { return []; } finally { off?.(); }
}

/**
 * Ask to close everything a project has open: Browser tabs, panel terminals and dev servers. False when nothing is open.
 * `local` false (a window on another machine): this Mac's servers are not that project's, so none are listed.
 */
export async function askCloseAll(client: Pick<HostClient, 'call'>, projectId: string, terminals: readonly string[], local: boolean): Promise<boolean> {
  const [tabs, found] = await Promise.all([openTabs(projectId), local ? freshServers(projectId) : []]);
  // One Stop per program: a server on two ports is one process.
  const servers = [...new Map(found.map((s) => [s.pid, { pid: s.pid, port: s.port }])).values()];
  if (tabs.length + terminals.length + servers.length === 0) return false;
  const running = await runningTerminals(client, terminals);
  useCloseMany.getState().set({ kind: 'all', projectId, ids: [...terminals], running, servers, tabs: tabs.map((t) => ({ id: t.id, url: t.error?.url ?? t.url })) });
  return true;
}

/** Open a page for a chat. Records the tab only if the app opened a new one. Returns the tab id. */
export async function openPageForChat(projectId: string, sessionId: string, url: string): Promise<string | null> {
  const before = await openTabIds(projectId);
  const tabId = await preload().browser.openTab(projectId, url);
  if (tabId && !before.has(tabId)) {
    const list = byChat.get(sessionId) ?? [];
    byChat.set(sessionId, [...list.filter((h) => h.tabId !== tabId), { projectId, tabId, url }]);
  }
  return tabId;
}

export const helperCount = (sessionId: string): number => byChat.get(sessionId)?.length ?? 0;
/** Tests and a chat that is gone. */
export const forgetHelpers = (sessionId: string): void => { byChat.delete(sessionId); };

export interface ClosedHelpers { count: number; undo(): void }

/**
 * Close the pages the app opened for this chat that are still open. The chat's record is dropped either way, so switching the Labs switch on
 * later never closes old pages by surprise; with the switch Off nothing closes. Returns null when nothing closed.
 */
export async function closeHelpersFor(sessionId: string): Promise<ClosedHelpers | null> {
  const list = byChat.get(sessionId);
  if (!list || list.length === 0) return null;
  byChat.delete(sessionId);
  if (!list.every((h) => labs.allows(CLOSE_MANY.labId, { projectId: h.projectId }))) return null;
  const closed: Helper[] = [];
  const open = new Map<string, Set<string>>();
  for (const h of list) {
    if (!open.has(h.projectId)) open.set(h.projectId, await openTabIds(h.projectId));
    if (open.get(h.projectId)!.has(h.tabId)) { preload().browser.closeTab(h.projectId, h.tabId); closed.push(h); }
  }
  if (closed.length === 0) return null;
  return {
    count: closed.length,
    undo: () => { for (const h of closed) void preload().browser.openTab(h.projectId, h.url || undefined).then((id) => { if (id) byChat.set(sessionId, [...(byChat.get(sessionId) ?? []), { ...h, tabId: id }]); }).catch(() => undefined); },
  };
}
