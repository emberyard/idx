/**
 * IDX-1622: the SQL that fills the usage rollup. Two small tables kept in step with `usage_messages` by the triggers of the migration (db/migrations.ts), so the Activity page's Lifetime question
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
const dayKeyVals = (r: string): string => `${r}day, ${r}agent, (CASE WHEN ${r}chat_id IS NULL THEN 0 ELSE 1 END), ${dim(r, 'account_id')}, ${dim(r, 'model')}, ${dim(r, 'project_id')}`;
const nOf = (r: string, col: string): string => `(CASE WHEN ${r}${col} IS NULL THEN 0 ELSE 1 END)`;
const sOf = (r: string, col: string): string => `COALESCE(${r}${col}, 0)`;

const CHAT_COLS = `${CHAT_PK}, app, replies, tracked, ${SUMS.map(([a]) => `n_${a}, s_${a}`).join(', ')}, unpriced, last_ts`;
const DAY_COLS = `${DAY_PK}, replies, n_out, s_out, n_est, s_est`;

/** `ON CONFLICT ... DO UPDATE` that adds the incoming figures to the held row. */
const chatAdd = `ON CONFLICT(${CHAT_PK}) DO UPDATE SET replies = replies + excluded.replies, tracked = tracked + excluded.tracked, ${SUMS.map(([a]) => `n_${a} = n_${a} + excluded.n_${a}, s_${a} = s_${a} + excluded.s_${a}`).join(', ')}, unpriced = unpriced + excluded.unpriced, last_ts = MAX(last_ts, excluded.last_ts)`;
const dayAdd = `ON CONFLICT(${DAY_PK}) DO UPDATE SET replies = replies + excluded.replies, n_out = n_out + excluded.n_out, s_out = s_out + excluded.s_out, n_est = n_est + excluded.n_est, s_est = s_est + excluded.s_est`;

/** The statement that adds the rows with `id` in (@lo, @hi] to the chat rollup (the same figures the triggers add, grouped). */
export const ROLLUP_FILL_CHAT = `INSERT INTO usage_rollup_chat (${CHAT_COLS})
  SELECT ${chatKeyVals('')}, MAX(CASE WHEN chat_id IS NULL THEN 0 ELSE 1 END), COUNT(*), SUM(${trackedOf('')}), ${SUMS.map(([, c]) => `SUM(${nOf('', c)}), SUM(${sOf('', c)})`).join(', ')}, SUM(CASE WHEN est_micros IS NULL THEN 1 ELSE 0 END), MAX(ts)
  FROM usage_messages WHERE id > @lo AND id <= @hi GROUP BY ${chatKeyVals('')} ${chatAdd}`;

/** The same for the day rollup. */
export const ROLLUP_FILL_DAY = `INSERT INTO usage_rollup_day (${DAY_COLS})
  SELECT ${dayKeyVals('')}, COUNT(*), SUM(${nOf('', 'out_tokens')}), SUM(${sOf('', 'out_tokens')}), SUM(${nOf('', 'est_micros')}), SUM(${sOf('', 'est_micros')})
  FROM usage_messages WHERE id > @lo AND id <= @hi GROUP BY ${dayKeyVals('')} ${dayAdd}`;
