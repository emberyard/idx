// How many live suites may run at once. Same rule as scripts/live/live-lock.sh:
// IDX_LIVE_SLOTS wins, then SLOTS, then live-slots.conf, then 6. A conf value never
// beats an environment value (sourcing the conf must not clobber the env).

export const SLOTS_DEFAULT = 6;

export function slotCount(env = process.env, confText = '') {
  let fromConf = '';
  for (const line of String(confText).split('\n')) {
    const m = /^\s*(?:export\s+)?SLOTS=(["']?)(\d+)\1\s*$/.exec(line);
    if (m) fromConf = m[2];
  }
  const fromEnv = String(env.IDX_LIVE_SLOTS ?? '').trim() || String(env.SLOTS ?? '').trim();
  const raw = fromEnv || fromConf || String(SLOTS_DEFAULT);
  if (!/^[1-9]\d*$/.test(raw)) throw new Error(`SLOTS must be a positive number, got '${raw}'`);
  return Number(raw);
}

/** Run `worker(item)` with at most `limit` calls in flight. Results stay in input order. */
export async function runBounded(items, limit, worker) {
  const results = new Array(items.length);
  const width = Math.min(Math.max(1, limit), items.length);
  let cursor = 0;
  const loops = [];
  for (let w = 0; w < width; w++) {
    loops.push((async () => {
      for (;;) {
        const i = cursor++;
        if (i >= items.length) return;
        results[i] = await worker(items[i], i);
      }
    })());
  }
  await Promise.all(loops);
  return results;
}
