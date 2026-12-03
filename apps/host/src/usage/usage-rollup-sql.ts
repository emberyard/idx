/**
 * IDX-1622: the SQL of the usage rollup. Two small tables kept in step with `usage_messages` by triggers, so the Activity page's Lifetime question
 * reads thousands of rows instead of every reply.
 *  - `usage_rollup_chat`: one row per chat (or outside chat, or none) x agent x account x model x project x work item, all time: counts, token sums,
 *    the estimate, the newest reply time. Gives groups, totals and distinct chats.
 *  - `usage_rollup_day`: one row per day x agent x app x account x model x project: replies, output tokens, estimate. Gives the per-day bars.
 * A number that no reply reported stays unknown: each sum has a count of the replies that reported it (`n_*`); no count = null, never 0.
 * Null dimensions are stored as '' (a real value is never empty).
 * The tables hold exactly the rows of `usage_messages` whose id is at or below `usage_rollup_state.upto`: a database that already holds replies at the
 * migration starts at 0 and `UsageRollup` fills it in short chunks after start; an empty one starts complete. Additive only: no column of a shipped
 * table changes, and a build that does not know the tables still reads and writes `usage_messages` as before.
 * One known limit: when a reply with no chat of the app moves to another bucket (a link filled in later), the old bucket's `last_ts` is not read back (that needs a scan with
 * no index), so it can be later than the truth; the reply is still counted in the bucket it moved to. Counts and sums are always exact.
 */

/** `upto` when the rollup holds every row. */
export const ROLLUP_COMPLETE = 9_007_199_254_740_991;

const SUMS = [
  ['in', 'in_tokens'],
  ['out', 'out_tokens'],
  ['cw', 'cache_write_tokens'],
  ['cr', 'cache_read_tokens'],
  ['est', 'est_micros'],
] as const;

/** The key of the chat rollup for a row alias (`NEW`, `OLD`) or the plain columns (alias ''). */
const chatKey = (r: string): string => `COALESCE(${r}chat_id, CASE WHEN ${r}outside_key IS NULL THEN NULL ELSE 'outside:' || ${r}outside_key END, '')`;
const dim = (r: string, c: string): string => `COALESCE(${r}${c}, '')`;
const trackedOf = (r: string): string => `(CASE WHEN ${r}in_tokens IS NOT NULL OR ${r}out_tokens IS NOT NULL OR ${r}cache_write_tokens IS NOT NULL OR ${r}cache_read_tokens IS NOT NULL THEN 1 ELSE 0 END)`;

const CHAT_PK = 'chat_key, agent, account_id, model, project_id, work_item_id';
const DAY_PK = 'day, agent, app, account_id, model, project_id';

/** The values of one row as a chat-rollup key, in column order. */
const chatKeyVals = (r: string): string => `${chatKey(r)}, ${r}agent, ${dim(r, 'account_id')}, ${dim(r, 'model')}, ${dim(r, 'project_id')}, ${dim(r, 'work_item_id')}`;
const chatKeyWhere = (r: string): string => `chat_key = ${chatKey(r)} AND agent = ${r}agent AND account_id = ${dim(r, 'account_id')} AND model = ${dim(r, 'model')} AND project_id = ${dim(r, 'project_id')} AND work_item_id = ${dim(r, 'work_item_id')}`;
const dayKeyVals = (r: string): string => `${r}day, ${r}agent, (CASE WHEN ${r}chat_id IS NULL THEN 0 ELSE 1 END), ${dim(r, 'account_id')}, ${dim(r, 'model')}, ${dim(r, 'project_id')}`;
const dayKeyWhere = (r: string): string => `day = ${r}day AND agent = ${r}agent AND app = (CASE WHEN ${r}chat_id IS NULL THEN 0 ELSE 1 END) AND account_id = ${dim(r, 'account_id')} AND model = ${dim(r, 'model')} AND project_id = ${dim(r, 'project_id')}`;

const nOf = (r: string, col: string): string => `(CASE WHEN ${r}${col} IS NULL THEN 0 ELSE 1 END)`;
const sOf = (r: string, col: string): string => `COALESCE(${r}${col}, 0)`;

const CHAT_COLS = `${CHAT_PK}, app, replies, tracked, ${SUMS.map(([a]) => `n_${a}, s_${a}`).join(', ')}, unpriced, last_ts`;
const DAY_COLS = `${DAY_PK}, replies, n_out, s_out, n_est, s_est`;

/** `ON CONFLICT ... DO UPDATE` that adds the incoming figures to the held row. */
const chatAdd = `ON CONFLICT(${CHAT_PK}) DO UPDATE SET replies = replies + excluded.replies, tracked = tracked + excluded.tracked, ${SUMS.map(([a]) => `n_${a} = n_${a} + excluded.n_${a}, s_${a} = s_${a} + excluded.s_${a}`).join(', ')}, unpriced = unpriced + excluded.unpriced, last_ts = MAX(last_ts, excluded.last_ts)`;
const dayAdd = `ON CONFLICT(${DAY_PK}) DO UPDATE SET replies = replies + excluded.replies, n_out = n_out + excluded.n_out, s_out = s_out + excluded.s_out, n_est = n_est + excluded.n_est, s_est = s_est + excluded.s_est`;

/** Adds one row (alias `R`) to both tables. */
function plus(r: string): string {
  return `INSERT INTO usage_rollup_chat (${CHAT_COLS}) VALUES (${chatKeyVals(r)}, (CASE WHEN ${r}chat_id IS NULL THEN 0 ELSE 1 END), 1, ${trackedOf(r)}, ${SUMS.map(([a, c]) => `${nOf(r, c)}, ${sOf(r, c)}`).join(', ')}, (CASE WHEN ${r}est_micros IS NULL THEN 1 ELSE 0 END), ${r}ts) ${chatAdd};
  INSERT INTO usage_rollup_day (${DAY_COLS}) VALUES (${dayKeyVals(r)}, 1, ${nOf(r, 'out_tokens')}, ${sOf(r, 'out_tokens')}, ${nOf(r, 'est_micros')}, ${sOf(r, 'est_micros')}) ${dayAdd};`;
}

/** Takes one row (alias `R`) out of both tables. A bucket left with no reply goes. `R.ts` was the newest of its bucket: the newest left is read back. */
function minus(r: string): string {
  return `UPDATE usage_rollup_chat SET replies = replies - 1, tracked = tracked - ${trackedOf(r)}, ${SUMS.map(([a, c]) => `n_${a} = n_${a} - ${nOf(r, c)}, s_${a} = s_${a} - ${sOf(r, c)}`).join(', ')}, unpriced = unpriced - (CASE WHEN ${r}est_micros IS NULL THEN 1 ELSE 0 END) WHERE ${chatKeyWhere(r)};
  DELETE FROM usage_rollup_chat WHERE ${chatKeyWhere(r)} AND replies <= 0;
  UPDATE usage_rollup_chat SET last_ts = COALESCE((SELECT MAX(ts) FROM usage_messages WHERE chat_id = ${r}chat_id AND agent = ${r}agent AND ${dim('', 'account_id')} = ${dim(r, 'account_id')} AND ${dim('', 'model')} = ${dim(r, 'model')} AND ${dim('', 'project_id')} = ${dim(r, 'project_id')} AND ${dim('', 'work_item_id')} = ${dim(r, 'work_item_id')}), last_ts) WHERE ${r}chat_id IS NOT NULL AND ${chatKeyWhere(r)} AND last_ts = ${r}ts;
  UPDATE usage_rollup_day SET replies = replies - 1, n_out = n_out - ${nOf(r, 'out_tokens')}, s_out = s_out - ${sOf(r, 'out_tokens')}, n_est = n_est - ${nOf(r, 'est_micros')}, s_est = s_est - ${sOf(r, 'est_micros')} WHERE ${dayKeyWhere(r)};
  DELETE FROM usage_rollup_day WHERE ${dayKeyWhere(r)} AND replies <= 0;`;
}

const held = 'OLD.id <= (SELECT upto FROM usage_rollup_state)';
const heldNew = 'NEW.id <= (SELECT upto FROM usage_rollup_state)';
const sameBucket = ['agent', 'account_id', 'model', 'project_id', 'chat_id', 'outside_key', 'work_item_id', 'day', 'ts'].map((c) => `OLD.${c} IS NEW.${c}`).join(' AND ');

/** Same bucket, new figures (a streamed reply's later line, a repaired estimate): the difference is added. */
const delta = `UPDATE usage_rollup_chat SET tracked = tracked + (${trackedOf('NEW.')} - ${trackedOf('OLD.')}), ${SUMS.map(([a, c]) => `n_${a} = n_${a} + (${nOf('NEW.', c)} - ${nOf('OLD.', c)}), s_${a} = s_${a} + (${sOf('NEW.', c)} - ${sOf('OLD.', c)})`).join(', ')}, unpriced = unpriced + ((CASE WHEN NEW.est_micros IS NULL THEN 1 ELSE 0 END) - (CASE WHEN OLD.est_micros IS NULL THEN 1 ELSE 0 END)) WHERE ${chatKeyWhere('OLD.')};
  UPDATE usage_rollup_day SET n_out = n_out + (${nOf('NEW.', 'out_tokens')} - ${nOf('OLD.', 'out_tokens')}), s_out = s_out + (${sOf('NEW.', 'out_tokens')} - ${sOf('OLD.', 'out_tokens')}), n_est = n_est + (${nOf('NEW.', 'est_micros')} - ${nOf('OLD.', 'est_micros')}), s_est = s_est + (${sOf('NEW.', 'est_micros')} - ${sOf('OLD.', 'est_micros')}) WHERE ${dayKeyWhere('OLD.')};`;

/** The whole step of the migration: tables, state, triggers. An empty `usage_messages` starts complete; one with rows starts at 0 (filled after start). */
export const ROLLUP_MIGRATION = `
  CREATE TABLE IF NOT EXISTS usage_rollup_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    upto INTEGER NOT NULL,
    built_at INTEGER
  );
  INSERT OR IGNORE INTO usage_rollup_state (id, upto, built_at) VALUES (1, CASE WHEN EXISTS (SELECT 1 FROM usage_messages) THEN 0 ELSE ${ROLLUP_COMPLETE} END, NULL);
  CREATE TABLE IF NOT EXISTS usage_rollup_chat (
    chat_key TEXT NOT NULL,
    agent TEXT NOT NULL,
    account_id TEXT NOT NULL,
    model TEXT NOT NULL,
    project_id TEXT NOT NULL,
    work_item_id TEXT NOT NULL,
    app INTEGER NOT NULL,
    replies INTEGER NOT NULL,
    tracked INTEGER NOT NULL,
    n_in INTEGER NOT NULL, s_in INTEGER NOT NULL,
    n_out INTEGER NOT NULL, s_out INTEGER NOT NULL,
    n_cw INTEGER NOT NULL, s_cw INTEGER NOT NULL,
    n_cr INTEGER NOT NULL, s_cr INTEGER NOT NULL,
    n_est INTEGER NOT NULL, s_est INTEGER NOT NULL,
    unpriced INTEGER NOT NULL,
    last_ts INTEGER NOT NULL,
    PRIMARY KEY (${CHAT_PK})
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS usage_rollup_day (
    day TEXT NOT NULL,
    agent TEXT NOT NULL,
    app INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    model TEXT NOT NULL,
    project_id TEXT NOT NULL,
    replies INTEGER NOT NULL,
    n_out INTEGER NOT NULL, s_out INTEGER NOT NULL,
    n_est INTEGER NOT NULL, s_est INTEGER NOT NULL,
    PRIMARY KEY (${DAY_PK})
  ) WITHOUT ROWID;
  CREATE TRIGGER IF NOT EXISTS usage_rollup_ai AFTER INSERT ON usage_messages WHEN ${heldNew} BEGIN
  ${plus('NEW.')}
  END;
  CREATE TRIGGER IF NOT EXISTS usage_rollup_ad AFTER DELETE ON usage_messages WHEN ${held} BEGIN
  ${minus('OLD.')}
  END;
  CREATE TRIGGER IF NOT EXISTS usage_rollup_au_same AFTER UPDATE ON usage_messages WHEN ${held} AND ${sameBucket} BEGIN
  ${delta}
  END;
  CREATE TRIGGER IF NOT EXISTS usage_rollup_au_move AFTER UPDATE ON usage_messages WHEN ${held} AND NOT (${sameBucket}) BEGIN
  ${minus('OLD.')}
  ${plus('NEW.')}
  END;
`;

/** The statement that adds the rows with `id` in (@lo, @hi] to the chat rollup (the same figures the triggers add, grouped). */
export const ROLLUP_FILL_CHAT = `INSERT INTO usage_rollup_chat (${CHAT_COLS})
  SELECT ${chatKeyVals('')}, MAX(CASE WHEN chat_id IS NULL THEN 0 ELSE 1 END), COUNT(*), SUM(${trackedOf('')}), ${SUMS.map(([, c]) => `SUM(${nOf('', c)}), SUM(${sOf('', c)})`).join(', ')}, SUM(CASE WHEN est_micros IS NULL THEN 1 ELSE 0 END), MAX(ts)
  FROM usage_messages WHERE id > @lo AND id <= @hi GROUP BY ${chatKeyVals('')} ${chatAdd}`;

/** The same for the day rollup. */
export const ROLLUP_FILL_DAY = `INSERT INTO usage_rollup_day (${DAY_COLS})
  SELECT ${dayKeyVals('')}, COUNT(*), SUM(${nOf('', 'out_tokens')}), SUM(${sOf('', 'out_tokens')}), SUM(${nOf('', 'est_micros')}), SUM(${sOf('', 'est_micros')})
  FROM usage_messages WHERE id > @lo AND id <= @hi GROUP BY ${dayKeyVals('')} ${dayAdd}`;
