// IDX-1270: the pure half of `pnpm check:models` (scripts/check-models.mjs): compares the model facts the app still writes down
// (packages/protocol/src/config.ts) with the lists the installed agents report. No I/O here, so it is unit-tested
// (packages/protocol/test/check-models.test.ts).

/** A Cursor id carries options in brackets (`grok-4.7[context=256k,fast=true]`); the base id is what names the model. */
export const baseId = (id) => String(id).replace(/\[.*\]$/, '').trim().toLowerCase();

/**
 * The model's family, the same rule as the renderer's "Latest" split (MODEL_MENU): the id without its version numbers and
 * without the variant words. `claude-opus-5-5` -> `claude-opus`, `gpt-5.6-sol` -> `gpt-sol`, `gemini-4-neon` -> `gemini-neon`.
 */
export function familyOf(id, variantWords = []) {
  const words = baseId(id).split('/').pop().split('-');
  const keep = words.filter((w, i) => i === 0 || (!/^\d+([.p]\d+)*$/.test(w) && !variantWords.includes(w)));
  return keep.join('-');
}

/**
 * Compares the written-down leftovers with what the agents reported. `live` maps an agent ('claude', 'gemini', 'cursor', ...)
 * to `{ ok: true, models: string[], efforts?: string[], version?: string }` or `{ ok: false, reason }`.
 * Returns findings `{ level: 'warn' | 'info', agent, what, detail }`. A warn means a written-down fact is out of date.
 */
export function compareModels({ early, families, variantWords, priceRows, priceChecked, menuVerifiedOn, effortFallback, today }, live) {
  const out = [];
  const add = (level, agent, what, detail) => out.push({ level, agent, what, detail });
  const listed = (agent) => (live[agent]?.ok ? live[agent].models.map(baseId) : undefined);
  const anywhere = (id) => Object.entries(live).filter(([, v]) => v.ok && v.models.some((m) => baseId(m) === id || baseId(m).endsWith(`/${id}`))).map(([k]) => k);
  const days = (iso) => (Date.parse(today) - Date.parse(iso)) / 86_400_000;

  // 1. Early rows: a model the agent does not list yet. Once it lists it, the row is dead weight; one nobody lists is unproven.
  for (const [agent, rows] of Object.entries(early)) {
    for (const r of rows) {
      const own = listed(agent);
      if (own?.includes(r.id)) add('warn', agent, `early row ${r.id}`, `${agent} lists it itself now: remove it from MODELS.early`);
      else if (anywhere(r.id).length === 0) add('warn', agent, `early row ${r.id}`, 'no installed agent lists this id: re-check the vendor page before keeping it');
      else add('info', agent, `early row ${r.id}`, `not in ${agent}'s own list; listed by ${anywhere(r.id).join(', ')}`);
    }
  }

  // 2. Featured families (Cursor's long list): a featured family nothing lists is stale; a new family is reported so it can be featured.
  for (const [agent, fams] of Object.entries(families)) {
    const own = listed(agent);
    if (!own || fams.length === 0) continue;
    const seen = new Set(own.map((m) => familyOf(m, variantWords)));
    for (const f of fams) if (!seen.has(f)) add('warn', agent, `featured family ${f}`, `${agent} lists no model of this family any more: drop it from MODEL_MENU.families`);
    const extra = [...seen].filter((f) => !fams.includes(f) && f !== 'default' && f !== 'auto');
    if (extra.length) add('info', agent, 'families not featured', `${extra.join(', ')} (shown under "More models"; feature one by adding it to MODEL_MENU.families)`);
  }

  // 3. Price rows: used only to estimate a cost. A row no listed model matches may be retired; a listed model no row matches has no estimate.
  const priced = ['gemini', 'grok'];
  for (const row of priceRows) {
    const re = new RegExp(row.match, 'i');
    const hit = Object.values(live).some((v) => v.ok && v.models.some((m) => re.test(baseId(m))));
    if (!hit) add('info', 'price', row.name, 'no installed agent lists a model this row matches (retired, or just not on these accounts)');
  }
  for (const agent of priced) {
    for (const m of listed(agent) ?? []) {
      if (m === 'auto' || m === 'default' || m.startsWith('auto-')) continue;
      if (!priceRows.some((r) => new RegExp(r.match, 'i').test(m))) add('warn', agent, `unpriced ${m}`, 'no PRICE_TABLE row: its chats show "Cost not priced"');
    }
  }
  if (days(priceChecked) > 30) add('warn', 'price', 'PRICE_TABLE.checked', `${priceChecked} is over 30 days old: re-read the vendors' pricing pages`);
  if (days(menuVerifiedOn) > 30) add('warn', 'menu', 'MODEL_MENU.verifiedOn', `${menuVerifiedOn} is over 30 days old: re-read cursor.com/docs/models`);

  // 4. Effort: a fixed fallback list should not lack a level the agent offers (the live list wins in the app, this is a heads-up).
  for (const [agent, levels] of Object.entries(effortFallback)) {
    const rep = live[agent]?.ok ? live[agent].efforts : undefined;
    if (!rep) continue;
    const missing = rep.filter((l) => !levels.includes(l) && ['low', 'medium', 'high', 'xhigh', 'max'].includes(l));
    if (missing.length) add('info', agent, 'effort fallback', `agent offers ${missing.join(', ')} beyond the fallback ${levels.join('/')} (the app uses the agent's own list)`);
  }
  return out;
}
