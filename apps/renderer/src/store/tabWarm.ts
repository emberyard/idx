import { HISTORY, TAB_WARM } from '#config';
import { flushSessionEvents } from './eventQueue';
import type { HostClient } from '../host/rpc';
import { mergePage, withoutStrays } from './hydrate';
import { cursorOf } from './reduce';
import { projectSessions } from './selectors';
import { READY, type IdxState, type IdxStore } from './store';

/** The tab under the pointer, then one neighbour on each side, capped. */
export function warmTargets(ids: readonly string[], index: number, neighbours: number = TAB_WARM.neighbours, max: number = TAB_WARM.maxProjects): string[] {
  if (index < 0 || index >= ids.length) return [];
  const want = [index];
  for (let d = 1; d <= neighbours; d++) want.push(index - d, index + d);
  const out: string[] = [];
  for (const i of want) {
    if (i < 0 || i >= ids.length) continue;
    const id = ids[i]!;
    if (!out.includes(id)) out.push(id);
    if (out.length >= max) break;
  }
  return out;
}

/** The chat a switch would show: the one already chosen for the project, else the newest chat. */
export function frontChatId(s: Pick<IdxState, 'sessions' | 'activeSessionByProject'>, projectId: string): string | null {
  const chosen = s.activeSessionByProject[projectId];
  if (chosen && s.sessions[chosen] && !s.sessions[chosen].archived) return chosen;
  const list = projectSessions(s.sessions, projectId).filter((x) => !x.archived);
  list.sort((a, b) => b.lastEventAt - a.lastEventAt);
  return list[0]?.id ?? null;
}

export interface TabWarmer {
  /** Pointer entered the tab at `index` in `ids` (strip order). */
  hover(ids: readonly string[], index: number): void;
  /** Pointer left, or a drag started: drop a read that has not finished. */
  leave(): void;
  stop(): void;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Ticket 803. Reads only (`session.list`, `session.messages`). A read still in flight when the pointer leaves is not
 * written. Pages this warmer loaded, and only those, are dropped past `maxProjects` (never the project in front).
 */
export function createTabWarmer(client: HostClient, store: IdxStore, opts?: { delayMs?: number; maxProjects?: number }): TabWarmer {
  const delayMs = opts?.delayMs ?? TAB_WARM.delayMs;
  const maxProjects = opts?.maxProjects ?? TAB_WARM.maxProjects;
  let gen = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const lru: string[] = [];
  const owned = new Map<string, string>();
  const real = new Set<string>();
  const activeNow = store.getState().activeProjectId;
  if (activeNow) real.add(activeNow);
  const unsub = store.subscribe((s) => { if (s.activeProjectId) real.add(s.activeProjectId); });

  const touch = (id: string) => {
    const at = lru.indexOf(id);
    if (at >= 0) lru.splice(at, 1);
    lru.push(id);
  };

  const drop = (projectId: string) => {
    const sid = owned.get(projectId);
    owned.delete(projectId);
    if (!sid || real.has(projectId)) return;
    store.setState((s) => {
      if (s.activeProjectId === projectId || !s.messages[sid]) return {};
      const messages = { ...s.messages };
      delete messages[sid];
      const messagesLoad = { ...s.messagesLoad };
      delete messagesLoad[sid];
      return { messages, messagesLoad };
    });
  };

  const evict = (keep: ReadonlySet<string>) => {
    const active = store.getState().activeProjectId;
    const extra = () => [...owned.keys()].filter((id) => id !== active && !real.has(id));
    while (extra().length > maxProjects) {
      const victim = lru.find((id) => extra().includes(id) && !keep.has(id));
      if (!victim) break;
      lru.splice(lru.indexOf(victim), 1);
      drop(victim);
    }
  };

  const cancelled = (mine: number) => mine !== gen;

  async function ensureList(projectId: string, mine: number): Promise<void> {
    for (let i = 0; i < TAB_WARM.waitTries && !cancelled(mine); i++) {
      if (store.getState().sessionsLoad[projectId]?.status !== 'loading') break;
      await wait(TAB_WARM.waitMs);
    }
    if (cancelled(mine) || store.getState().sessionsLoad[projectId]?.status === 'ready') return;
    let list;
    try { list = await client.call('session.list', { projectId }); } catch { return; }
    if (cancelled(mine) || store.getState().sessionsLoad[projectId]?.status === 'ready') return;
    store.setState((s) => {
      if (cancelled(mine) || s.sessionsLoad[projectId]?.status === 'ready') return {};
      const sessions = { ...s.sessions };
      for (const x of list) {
        const cur = s.sessions[x.id];
        sessions[x.id] = cur && cur.lastEventAt >= x.lastEventAt ? cur : x;
      }
      return { sessions, sessionsLoad: { ...s.sessionsLoad, [projectId]: READY } };
    });
  }

  async function ensurePage(projectId: string, mine: number): Promise<void> {
    const sid = frontChatId(store.getState(), projectId);
    if (!sid || cancelled(mine)) return;
    if (store.getState().messagesLoad[sid]?.status === 'ready') { touch(projectId); return; }
    let page;
    try { page = await client.call('session.messages', { sessionId: sid, limit: HISTORY.pageSize }); } catch { return; }
    flushSessionEvents();
    if (cancelled(mine) || store.getState().messagesLoad[sid]?.status === 'ready') return;
    let wrote = false;
    store.setState((s) => {
      if (cancelled(mine) || s.messagesLoad[sid]?.status === 'loading' || s.messagesLoad[sid]?.status === 'ready') return {};
      wrote = true;
      const kept = s.permissions[sid];
      return {
        messages: { ...s.messages, [sid]: mergePage(page.messages, withoutStrays(s.messages[sid] ?? [], page.messages)) },
        permissions: { ...s.permissions, [sid]: Array.isArray(kept) ? kept : page.pendingPermissions.filter((p) => !p.resolvedAs) },
        messagesLoad: { ...s.messagesLoad, [sid]: READY },
        history: { ...s.history, [sid]: { hasMore: page.messages.length >= HISTORY.pageSize, loadingOlder: false, cursor: cursorOf(page.messages) } },
      };
    });
    if (!wrote) return;
    owned.set(projectId, sid);
    touch(projectId);
  }

  async function run(targets: readonly string[], mine: number): Promise<void> {
    const keep = new Set(targets);
    for (const id of targets) {
      if (cancelled(mine)) return;
      await ensureList(id, mine);
      if (cancelled(mine)) return;
      await ensurePage(id, mine);
      evict(keep);
    }
  }

  return {
    hover(ids, index) {
      gen += 1;
      const mine = gen;
      if (timer) clearTimeout(timer);
      const targets = warmTargets(ids, index, TAB_WARM.neighbours, maxProjects);
      timer = setTimeout(() => { timer = null; void run(targets, mine); }, delayMs);
    },
    leave() {
      gen += 1;
      if (timer) { clearTimeout(timer); timer = null; }
    },
    stop() {
      gen += 1;
      if (timer) clearTimeout(timer);
      unsub();
    },
  };
}
