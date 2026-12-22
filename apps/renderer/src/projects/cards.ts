import { PROJECT_CARDS } from '@idx/protocol/config-project-cards';
import { useEffect } from 'react';
import type { HostClient, ProjectCard } from '../host/rpc';
import { formatAge } from '../lib/format';
import { useClient, useIdx, useIdxStore } from '../store/context';
import type { IdxStore } from '../store/store';
import { useCatchUp } from '../store/resync';

const C = PROJECT_CARDS;

/**
 * ticket 706: the "what is this" cards in the window's store. One sync per store: it asks the host for every listed project (the host answers
 * from its cache and reads stale ones in the background), asks again shortly while the host says it is still reading, and never asks more
 * often than `PROJECT_CARDS.renderer` allows. Display-only: nothing here writes.
 */
class CardSync {
  private last = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private polls = 0;
  private busy = false;
  constructor(private readonly client: HostClient, private readonly store: IdxStore) {}

  /** `focus` = the window came back (asks the host to read again, at most every `focusMinMs`); default = open / mount (at most every `minMs`). */
  ask(kind: 'open' | 'focus' = 'open'): void {
    const gap = kind === 'focus' ? C.renderer.focusMinMs : C.renderer.minMs;
    if (this.busy || Date.now() - this.last < gap) return;
    this.polls = 0;
    void this.run(kind === 'focus');
  }

  /** After a reconnect: asks at once, whatever the gap. */
  again(): void { this.last = 0; this.busy = false; this.ask('open'); }

  stop(): void { if (this.timer) clearTimeout(this.timer); this.timer = null; }

  private async run(refresh: boolean): Promise<void> {
    this.busy = true; this.last = Date.now();
    try {
      this.store.setState({ projectCardsLoad: 'loading' });
      const res = await this.client.call('project.cards', refresh ? { refresh: true } : {});
      if (!res) { this.store.setState({ projectCardsLoad: 'error' }); return; }
      this.store.setState((s) => ({ projectCardsLoad: 'ready', projectCards: { ...s.projectCards, ...Object.fromEntries(res.cards.map((c) => [c.projectId, c])) } }));
      if (res.refreshing > 0 && this.polls < C.renderer.pollMax) {
        this.polls++;
        this.stop();
        this.timer = setTimeout(() => { this.timer = null; void this.run(false); }, C.renderer.pollMs);
      } else {
        // The host is done reading (or we stopped asking): a card it never described stays undescribed. No skeleton forever (D47).
        this.store.setState({ projectCardsLoad: 'settled' });
      }
    } catch { this.store.setState({ projectCardsLoad: 'error' }); } finally { this.busy = false; }
  }
}

const syncs = new WeakMap<object, CardSync>();
function syncFor(client: HostClient, store: IdxStore): CardSync {
  let s = syncs.get(store);
  if (!s) { s = new CardSync(client, store); syncs.set(store, s); }
  return s;
}

/** Mount once per surface that shows cards (Projects page, sidebar): reads on open and when the window comes back to the front. */
export function useProjectCardsSync(): void {
  const client = useClient();
  const store = useIdxStore();
  useEffect(() => {
    const sync = syncFor(client, store);
    sync.ask('open');
    const onFocus = (): void => sync.ask('focus');
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [client, store]);
  useCatchUp('project-cards', () => syncFor(client, store).again());
}

export const useProjectCard = (projectId: string): ProjectCard | undefined => useIdx((s) => s.projectCards[projectId]);

// ---------- words (pure) ----------

const COPY = C.copy;

/** The one line that says what the project is. */
export const aboutLine = (c: ProjectCard | undefined): string => !c || c.computedAt === null ? COPY.reading : c.folderMissing ? COPY.folderMissing : (c.description ?? COPY.noDescription);

/** Stack, then monorepo, then remote and branch: the second, quieter line. Empty parts are left out. */
export function metaLine(c: ProjectCard | undefined): string {
  if (!c || c.computedAt === null || c.folderMissing) return '';
  const parts: string[] = [];
  if (c.stack.length > 0) parts.push(c.stack.slice(0, 4).join(' · '));
  if (c.monorepo) parts.push(COPY.monorepo);
  if (!c.git) parts.push(COPY.noGit);
  else parts.push([c.remote ?? COPY.noRemote, c.branch].filter(Boolean).join(' · '));
  return parts.join(' · ');
}

export const unsavedWhy = (c: ProjectCard): string[] => c.unsavedReasons.map((r) => (r === 'dirty' ? COPY.unsavedWhy.dirty(c.dirty ?? 0) : r === 'unpushed' ? COPY.unsavedWhy.unpushed(c.unpushed ?? 0) : COPY.unsavedWhy.noRemote));

/** "last activity 3d ago" / "no activity found". */
export const sinceLine = (c: ProjectCard, now: number): string => {
  if (c.lastActivityAt === null) return COPY.never;
  const age = formatAge(Math.max(0, now - c.lastActivityAt));
  // formatAge says "now" under a minute: that is its own phrase, not "now ago".
  return age === formatAge(0) ? COPY.sinceJustNow : COPY.since(age);
};

/** The multi-line hover text: what it is, the stack and remote, the state and age, what is unsaved. Plain text (the kit tooltip, one line per row). */
export function hoverText(c: ProjectCard | undefined, now: number): string {
  if (!c || c.computedAt === null) return '';
  const lines = [aboutLine(c)];
  const meta = metaLine(c);
  if (meta) lines.push(meta);
  lines.push(`${COPY.states[c.state]}: ${sinceLine(c, now)}`);
  if (c.sampled) lines.push(COPY.sampled);
  if (c.unsaved) lines.push(`${COPY.unsaved}: ${unsavedWhy(c).join('; ')}`);
  if (c.descriptionSource) lines.push(`from ${c.descriptionSource}`);
  return lines.join('\n');
}
