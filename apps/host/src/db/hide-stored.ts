import type { Statement } from 'better-sqlite3';
import { HIDE_STORED } from '@idx/protocol/config-hide-stored';
import { hideSecrets } from '@idx/protocol/secret-mask';
import type { HideStoredState, Message, Permission } from '@idx/protocol/schemas';
import { hidePermission, RecordHider } from '../sessions/hide-records.js';
import type { Db } from './database.js';

/**
 * Ticket 1909: "Hide passwords in stored chats" (Settings ▸ Data). For rows written before new ones were masked. Runs only when the person
 * asks: first `count` (reads only, and remembers which rows hold something), then, after a confirm, `apply`, which touches those rows only.
 *
 * Both work in short slices on the engine's own connection, so a database in use stays usable. `apply` reads each row again and writes only
 * the text that still changes, one small transaction per slice; the database is the engine's alone, so nothing can come between. A stop or a
 * crash leaves whole rows: hidden or untouched. No row is deleted and nothing outside a matching value changes.
 *
 * Not touched: a request still waiting for an answer, messages waiting to be sent, prompts of schedules and workers (they are still to be used).
 */

type RowData = Record<string, unknown>;

interface Table {
  name: string;
  /** What rows are walked by: `rowid`, or the text id of a table stored without one. */
  key: 'rowid' | 'id';
  columns: readonly string[];
  where: string;
  /** The columns that change, or null when the row holds nothing to hide. */
  clean(row: RowData, hider: RecordHider): RowData | null;
}

const plain = (columns: readonly string[]) => (row: RowData): RowData | null => {
  const out: RowData = {};
  for (const c of columns) {
    const v = row[c];
    if (typeof v !== 'string') continue;
    const next = hideSecrets(v);
    if (next !== v) out[c] = next;
  }
  return Object.keys(out).length > 0 ? out : null;
};

/** Here the person asked for all of it, so the words of a message and a `!` command are covered too. */
function cleanParts(row: RowData, hider: RecordHider): RowData | null {
  let parts: unknown;
  try { parts = JSON.parse(String(row.parts)); } catch { return null; }
  if (!Array.isArray(parts)) return null;
  let next: unknown[];
  try { next = hider.parts(parts as Message['parts']) as unknown[]; } catch { return null; } // a part of an unknown shape: left alone
  let changed = next !== parts;
  next = next.map((p) => {
    const q = p as { type?: unknown; text?: unknown; command?: unknown; output?: unknown } | null;
    const fields = q?.type === 'text' ? ['text'] as const : q?.type === 'shell' ? ['command', 'output'] as const : [];
    let out = q;
    for (const f of fields) {
      const v = q?.[f];
      if (typeof v !== 'string') continue;
      const h = hideSecrets(v);
      if (h !== v) { out = { ...out, [f]: h }; changed = true; }
    }
    return out;
  });
  return changed ? { parts: JSON.stringify(next) } : null;
}

function cleanRequest(row: RowData): RowData | null {
  const read = (v: unknown): unknown => { try { return typeof v === 'string' ? JSON.parse(v) as unknown : undefined; } catch { return undefined; } };
  const meta = (read(row.meta) ?? {}) as Partial<Permission>;
  const before = { ...meta, id: String(row.id), sessionId: '', ts: 0, tool: String(row.tool), input: read(row.input), suggestions: read(row.suggestions) as unknown[] | undefined } as Permission;
  const after = hidePermission(before, false);
  if (after === before) return null;
  const out: RowData = {};
  if (after.input !== before.input) out.input = JSON.stringify(after.input);
  if (after.suggestions !== before.suggestions) out.suggestions = JSON.stringify(after.suggestions);
  const nextMeta = Object.fromEntries(Object.keys(meta).map((k) => [k, (after as unknown as RowData)[k]]));
  if (Object.keys(meta).some((k) => nextMeta[k] !== (meta as RowData)[k])) out.meta = JSON.stringify(nextMeta);
  return Object.keys(out).length > 0 ? out : null;
}

const words = (name: string, columns: readonly string[], key: Table['key'] = 'rowid', where = '1 = 1'): Table => ({ name, key, columns, where, clean: plain(columns) });

const TABLES: readonly Table[] = [
  { name: 'messages', key: 'rowid', columns: ['parts'], where: '1 = 1', clean: cleanParts },
  { name: 'permissions', key: 'rowid', columns: ['id', 'tool', 'input', 'suggestions', 'meta'], where: 'resolved_as IS NOT NULL', clean: cleanRequest },
  words('sessions', ['title', 'title_full', 'preview', 'last_error']),
  words('background_jobs', ['command', 'last_output'], 'id', "status != 'running'"),
  words('context_entries', ['text'], 'id'),
  words('asks', ['text'], 'id'),
  words('decision_notes', ['text'], 'id'),
];

export interface HideStoredDeps {
  db: Db;
  log(message: string, err?: unknown): void;
  /** The approvals log (memory and its file): how many lines hold something; `write` hides them. */
  approvals?: ((write: boolean) => number) | undefined;
  /** Search copies kept outside these tables: built again from the masked text. */
  refreshSearch?: (() => void) | undefined;
  /** Saved texts changed (the pass ended, was stopped or failed after some): windows that hold them read them again. */
  rewritten?: (() => void) | undefined;
  sliceMs?: number | undefined;
  pauseMs?: number | undefined;
}

export class HideStored {
  private state: HideStoredState['state'] = 'idle';
  private looked = 0;
  private total = 0;
  private hidden = 0;
  /** Keys of the rows with something to hide, per table (in `TABLES` order), from the last whole count. */
  private found: Array<Array<number | string>> = [];
  private approvalLines = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly prepared = new Map<string, Statement<unknown[]>>();

  constructor(private readonly d: HideStoredDeps) {}

  status(): HideStoredState {
    return { state: this.state, looked: this.looked, total: this.total, found: this.found.reduce((s, r) => s + r.length, 0) + this.approvalLines, hidden: this.hidden };
  }

  private get running(): boolean { return this.state === 'counting' || this.state === 'hiding'; }

  /** Reads every stored text once and remembers where something is. Changes nothing. */
  count(): HideStoredState {
    if (this.running) return this.status();
    this.found = TABLES.map(() => []);
    this.looked = 0;
    this.hidden = 0;
    this.approvalLines = 0;
    try {
      this.total = TABLES.reduce((s, t) => s + (this.d.db.prepare(`SELECT COUNT(*) AS n FROM ${t.name} WHERE ${t.where}`).get() as { n: number }).n, 0);
    } catch (err) { return this.fail(err); }
    this.state = 'counting';
    const hider = new RecordHider();
    let at = 0;
    let after: number | string | undefined;
    this.slices(() => {
      const t = TABLES[at];
      if (!t) {
        this.approvalLines = this.d.approvals?.(false) ?? 0;
        this.state = 'counted';
        return true;
      }
      const row = this.next(t, after);
      if (!row) { at += 1; after = undefined; return false; }
      after = row.rowKey as number | string;
      this.looked += 1;
      if (t.clean(row, hider) !== null) this.found[at]!.push(row.rowKey as number | string);
      return false;
    });
    return this.status();
  }

  /** Hides what the last count found. Does nothing without a finished count, so a press can never go further than what was shown. */
  apply(): HideStoredState {
    if (this.state !== 'counted') return this.status();
    this.state = 'hiding';
    this.looked = 0;
    this.total = this.status().found;
    const hider = new RecordHider();
    let at = 0;
    let i = 0;
    this.slices(() => {
      const t = TABLES[at];
      if (!t) {
        this.hidden += this.d.approvals?.(true) ?? 0;
        this.looked = this.total;
        this.found = [];
        this.approvalLines = 0;
        this.state = 'done';
        try { this.d.refreshSearch?.(); } catch (err) { this.d.log('search was not refreshed after hiding passwords', err); }
        this.d.log(`hide passwords: ${this.hidden} stored texts changed`);
        this.tell();
        return true;
      }
      const key = this.found[at]![i];
      if (key === undefined) { at += 1; i = 0; return false; }
      i += 1;
      this.looked += 1;
      const row = this.stmt(`SELECT ${t.key} AS rowKey, ${t.columns.join(', ')} FROM ${t.name} WHERE ${t.key} = ? AND ${t.where}`).get(key) as RowData | undefined;
      const next = row ? t.clean(row, hider) : null;
      if (next === null) return false; // gone, or hidden meanwhile
      const cols = Object.keys(next);
      const values: unknown[] = [...cols.map((c) => next[c]), key];
      this.stmt(`UPDATE ${t.name} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE ${t.key} = ?`).run(...values);
      this.hidden += 1;
      return false;
    }, true);
    return this.status();
  }

  /** Stops where it is. A stopped count is thrown away; what was hidden stays hidden. */
  stop(): HideStoredState {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.state === 'counting') { this.state = 'idle'; this.found = []; } else if (this.state === 'hiding') { this.state = 'stopped'; this.found = []; this.approvalLines = 0; this.tell(); }
    return this.status();
  }

  private next(t: Table, after: number | string | undefined): RowData | undefined {
    return this.stmt(`SELECT ${t.key} AS rowKey, ${t.columns.join(', ')} FROM ${t.name} WHERE ${t.key} > ? AND ${t.where} ORDER BY ${t.key} LIMIT 1`).get(after ?? (t.key === 'rowid' ? 0 : '')) as RowData | undefined;
  }

  private stmt(sql: string): Statement<unknown[]> {
    let s = this.prepared.get(sql);
    if (!s) this.prepared.set(sql, (s = this.d.db.prepare<unknown[]>(sql)));
    return s;
  }

  /** `step` does one row and says whether all is done; a slice is as many rows as fit in `sliceMs`. */
  private slices(step: () => boolean, writes = false): void {
    const budget = this.d.sliceMs ?? HIDE_STORED.sliceMs;
    const slice = (): boolean => {
      const t0 = performance.now();
      do { if (step()) return true; } while (performance.now() - t0 < budget);
      return false;
    };
    const run = (): void => {
      this.timer = null;
      const before = this.hidden;
      try {
        if (writes ? this.d.db.transaction(slice)() : slice()) return;
      } catch (err) { this.hidden = before; this.fail(err); return; }
      this.timer = setTimeout(run, this.d.pauseMs ?? HIDE_STORED.pauseMs);
      this.timer.unref?.();
    };
    this.timer = setTimeout(run, 0);
    this.timer.unref?.();
  }

  private fail(err: unknown): HideStoredState {
    this.d.log('hiding passwords in stored chats stopped', err);
    this.state = 'failed';
    this.found = [];
    this.approvalLines = 0;
    this.tell();
    return this.status();
  }

  private tell(): void { if (this.hidden > 0) this.d.rewritten?.(); }
}
