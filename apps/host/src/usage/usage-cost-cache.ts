import type { Db } from '../db/database.js';

/**
 * IDX-1601: `USAGE_EVENTS_FIXED` (usage-cost-fixed.ts) reads every Claude usage message of every chat (a window function over `json_each`)
 * each time it is used, and the Activity page used it in five or more statements per question. On a large database one `usage.activity`
 * call kept the host's single thread busy for 2.5 to 3.5 s, a page load asked it three or more times, and the host missed its pings and
 * was killed.
 *
 * The corrected costs are now worked out once per connection, chat by chat (the same rule, one small statement per chat, with the event
 * loop given back between chats), into a TEMP table that holds only the rows whose cost the rule changes. Every statement then joins that
 * small table. A row written after the table was made already carries the right cost (the rule runs when a reply is written), so it needs
 * no entry; a row with no entry keeps the cost it has. The table is made again when rows were imported since (`origin = 'import'` rows
 * are the only ones written outside a reply). A test keeps the result equal to the whole-table view.
 */
const TABLE = 'usage_cost_fix';

interface State { imported: number; done: boolean; building: Promise<void> | null }
const states = new WeakMap<Db, State>();

const importedCount = (db: Db): number => (db.prepare(`SELECT COUNT(*) AS n FROM usage_events WHERE origin = 'import'`).get() as { n: number }).n;

function reset(db: Db, imported: number): State {
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS ${TABLE} (id TEXT PRIMARY KEY, cost_usd REAL) WITHOUT ROWID; DELETE FROM temp.${TABLE};`);
  const st: State = { imported, done: false, building: null };
  states.set(db, st);
  return st;
}

/** Rows of one chat, in time order: a reply costs its stored running total minus the one before (the whole total when it went down). */
const ONE_CHAT = `
  INSERT OR REPLACE INTO temp.${TABLE} (id, cost_usd)
  SELECT f.id, f.delta FROM (
    SELECT id, CASE WHEN prev IS NULL THEN NULL ELSE ROUND(CASE WHEN tot >= prev THEN tot - prev ELSE tot END, 6) END AS delta
    FROM (
      SELECT 'turn:' || m.id AS id, json_extract(j.value, '$.totalCostUsd') AS tot,
        LAG(json_extract(j.value, '$.totalCostUsd')) OVER (ORDER BY m.ts, m.rowid) AS prev
      FROM messages m
      JOIN json_each(m.parts) j ON json_extract(j.value, '$.type') = 'usage'
      WHERE m.session_id = ? AND m.role = 'system' AND m.parts LIKE '%"type":"usage"%'
        AND typeof(json_extract(j.value, '$.totalCostUsd')) IN ('real', 'integer') AND json_extract(j.value, '$.totalCostUsd') > 0
    )
  ) f JOIN usage_events u ON u.id = f.id
  WHERE u.cost_usd IS NOT NULL AND f.delta > 0 AND f.delta IS NOT u.cost_usd`;

/** IDX-1519: a chat the one-time repair has rewritten (`cost_repair`) holds its final figures: it is passed through, never corrected again. The first reply of a chat keeps its stored figure (the shared rule). */
const claudeChats = (db: Db): string[] => (db.prepare(`SELECT id FROM sessions s WHERE s.kind = 'claude' AND NOT EXISTS (SELECT 1 FROM cost_repair r WHERE r.session_id = s.id)`).all() as Array<{ id: string }>).map((r) => r.id);

/** Works the corrected costs out now, all chats, without giving the event loop back (the first Activity question when nothing warmed it). */
function buildNow(db: Db, st: State): void {
  const one = db.prepare(ONE_CHAT);
  for (const id of claudeChats(db)) one.run(id);
  st.done = true;
}

/** The same, a chat at a time with the event loop given back between chats. Safe to call again: it joins the build in flight. */
export function warmFixedEvents(db: Db): Promise<void> {
  const imported = importedCount(db);
  let st = states.get(db);
  if (st?.done && st.imported === imported) return Promise.resolve();
  if (st?.building && st.imported === imported) return st.building;
  st = reset(db, imported);
  const mine = st;
  const one = db.prepare(ONE_CHAT);
  const ids = claudeChats(db);
  mine.building = (async () => {
    for (let i = 0; i < ids.length; i++) {
      if (states.get(db) !== mine || mine.done) return; // a newer build replaced this one, or a question already finished the work
      one.run(ids[i]);
      if (i % 4 === 3) await new Promise<void>((r) => { setImmediate(r); });
    }
    if (states.get(db) === mine) mine.done = true;
  })().finally(() => { if (states.get(db) === mine) mine.building = null; });
  return mine.building;
}

/** Makes sure the table is complete and returns the SQL to put where the table name `usage_events` would go. */
export function fixedEvents(db: Db): string {
  const imported = importedCount(db);
  let st = states.get(db);
  if (!st || st.imported !== imported) st = reset(db, imported);
  if (!st.done) buildNow(db, st);
  // IDX-1519: every Claude chat repaired and nothing to correct: the stored rows are final, the join is not needed.
  if (!st.building && claudeChats(db).length === 0) return 'usage_events';
  const cols = (db.prepare('PRAGMA table_info(usage_events)').all() as Array<{ name: string }>).map((c) => c.name);
  const list = cols.filter((c) => c !== 'cost_usd').map((c) => `ev.${c}`).join(', ');
  return `(SELECT ${list}, COALESCE(fx.cost_usd, ev.cost_usd) AS cost_usd FROM usage_events ev LEFT JOIN temp.${TABLE} fx ON fx.id = ev.id)`;
}

/** Forgets what was made (tests, and a ledger reset). */
export function forgetFixedEvents(db: Db): void { states.delete(db); }
