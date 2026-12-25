import { PROJECT_CARDS } from '@idx/protocol/config-project-cards';
import type { Project, ProjectCard, ProjectCardsResult } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import { section } from '../health/loop-watch.js';
import { type CardFacts, type ChatFacts, composeCard, makeGitRunner, readCardFacts, type RunGit } from './project-cards.js';

const trimSlash = (p: string): string => (p.length > 1 ? p.replace(/\/+$/, '') : p);

interface CacheRow { project_id: string; path: string; facts: string; computed_at: number }

export interface CardServiceDeps {
  db: Db;
  now: () => number;
  log: (msg: string, err?: unknown) => void;
  /** The projects a request may name (archived ones too); the default request is the non-archived ones. */
  projects: { list(opts?: { includeArchived?: boolean }): Project[] };
  /**
   * IDX-1555: chats the CLIs saved in a folder outside IDX (the Past chats index, one cached grouped read); null = not known (index off or still
   * building). Only the newest time is used, so a folder worked in daily from a terminal is not Dormant. Never read a store from here.
   */
  outside?: (() => Array<{ folder: string; lastActivityAt: number }> | null) | undefined;
  /** Tests: a fake git. */
  runGit?: RunGit | undefined;
  /** Tests: read a folder without touching the disk. */
  read?: ((path: string, run: RunGit) => Promise<CardFacts>) | undefined;
  /** Tests: shorter pause between ticks. */
  tickMs?: number | undefined;
}

/**
 * IDX-706 phase 1: serves the "what is this" cards. A request is answered at once from the cache (`project_cards`, IDX's own database);
 * a card that is missing or older than `refreshMinMs` is read again in the background, `perTick` projects at a time with a pause between
 * ticks, so the host stays responsive and a big list never blocks startup (nothing runs until the renderer asks). Display-only: the
 * folders are read, never written, and the only row written is the cache row. A read that fails is logged and the old card stays.
 */
export class ProjectCardService {
  private readonly run: RunGit;
  private readonly queue = new Map<string, Project>();
  private inFlight = 0;
  private pumping: Promise<void> | null = null;
  private stopped = false;
  private pruned = false;

  constructor(private readonly d: CardServiceDeps) {
    this.run = d.runGit ?? makeGitRunner();
  }

  /** The cards for `ids` (default: every listed project), plus how many are still being read. */
  cards(params: { ids?: string[] | undefined; refresh?: boolean | undefined } = {}): ProjectCardsResult {
    const now = this.d.now();
    const all = this.d.projects.list({ includeArchived: params.ids !== undefined });
    const want = params.ids ? new Set(params.ids) : null;
    const projects = all.filter((p) => !p.quick && (want === null || want.has(p.id)));
    const cache = section('project cards: cache', () => this.cached());
    const chat = section('project cards: chat counts', () => this.chatFacts());
    const outside = section('project cards: outside chats', () => this.outsideLast());
    const cards: ProjectCard[] = [];
    for (const p of projects) {
      const row = cache.get(p.id);
      let facts: CardFacts | null = null;
      if (row && row.path === p.path) { try { facts = JSON.parse(row.facts) as CardFacts; } catch { facts = null; } }
      const age = facts && row ? now - row.computed_at : Number.POSITIVE_INFINITY;
      const stale = facts === null || age >= PROJECT_CARDS.refreshMinMs || (params.refresh === true && age >= PROJECT_CARDS.forceMinMs);
      if (stale && !this.queue.has(p.id)) this.queue.set(p.id, p);
      const own = chat.get(p.id) ?? { chats: 0, lastChatAt: null };
      const out = outside.get(trimSlash(p.path));
      const lastChatAt = out !== undefined && (own.lastChatAt === null || out > own.lastChatAt) ? out : own.lastChatAt;
      cards.push(composeCard(p, facts, { chats: own.chats, lastChatAt }, facts && row ? row.computed_at : null, now));
    }
    if (!params.ids && !this.pruned) { this.pruned = true; this.prune(new Set(projects.map((p) => p.id))); }
    if (this.queue.size > 0) this.start();
    return { cards, refreshing: this.queue.size + this.inFlight };
  }

  /** Tests wait on this instead of sleeping: resolves when the queue is empty and nothing is being read. */
  async idle(): Promise<void> {
    while (this.pumping) await this.pumping;
  }

  dispose(): void { this.stopped = true; this.queue.clear(); }

  private cached(): Map<string, CacheRow> {
    try {
      return new Map((this.d.db.prepare('SELECT project_id, path, facts, computed_at FROM project_cards').all() as CacheRow[]).map((r) => [r.project_id, r]));
    } catch (err) { this.d.log('project cards: cache read failed', err); return new Map(); }
  }

  /** IDX-1555: folder (no trailing slash) to the newest time a CLI saved a chat there. One call per request; empty when unknown. */
  private outsideLast(): Map<string, number> {
    const out = new Map<string, number>();
    try {
      for (const f of this.d.outside?.() ?? []) { const k = trimSlash(f.folder); out.set(k, Math.max(out.get(k) ?? 0, f.lastActivityAt)); }
    } catch (err) { this.d.log('project cards: outside activity failed', err); }
    return out;
  }

  /** Chat numbers come from IDX's own database at every request (cheap, and always current). */
  private chatFacts(): Map<string, ChatFacts> {
    try {
      const rows = this.d.db.prepare(`SELECT project_id, COUNT(*) AS n, MAX(COALESCE(last_activity_at, last_event_at, created_at)) AS last
        FROM sessions WHERE archived = 0 AND kind != 'shell' GROUP BY project_id`).all() as Array<{ project_id: string; n: number; last: number | null }>;
      return new Map(rows.map((r) => [r.project_id, { chats: r.n, lastChatAt: r.last }]));
    } catch (err) { this.d.log('project cards: chat counts failed', err); return new Map(); }
  }

  private prune(keep: Set<string>): void {
    try {
      const stale = (this.d.db.prepare('SELECT project_id FROM project_cards').all() as Array<{ project_id: string }>).filter((r) => !keep.has(r.project_id));
      const del = this.d.db.prepare('DELETE FROM project_cards WHERE project_id = ?');
      for (const r of stale) del.run(r.project_id);
    } catch (err) { this.d.log('project cards: prune failed', err); }
  }

  private start(): void {
    if (this.pumping || this.stopped) return;
    this.pumping = this.pump().finally(() => { this.pumping = null; if (this.queue.size > 0 && !this.stopped) this.start(); });
  }

  private async pump(): Promise<void> {
    const read = this.d.read ?? readCardFacts;
    const save = this.d.db.prepare('INSERT OR REPLACE INTO project_cards (project_id, path, facts, computed_at) VALUES (?, ?, ?, ?)');
    while (this.queue.size > 0 && !this.stopped) {
      const batch = [...this.queue.values()].slice(0, PROJECT_CARDS.perTick);
      for (const p of batch) this.queue.delete(p.id);
      this.inFlight = batch.length;
      await Promise.all(batch.map(async (p) => {
        try {
          const facts = await read(p.path, this.run);
          save.run(p.id, p.path, JSON.stringify(facts), this.d.now());
        } catch (err) { this.d.log(`project cards: ${p.id} failed`, err); }
      }));
      this.inFlight = 0;
      if (this.queue.size > 0) await new Promise<void>((resolve) => setTimeout(resolve, this.d.tickMs ?? PROJECT_CARDS.tickMs).unref());
    }
  }
}
