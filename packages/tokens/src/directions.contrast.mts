import { measure, PAIRS } from './contrast.ts';
import { lookPalette } from './look.ts';
import { DIRECTIONS, directionPalette } from './directions.ts';
for (const d of ['base', ...DIRECTIONS] as const) for (const t of ['dark', 'light'] as const) {
  const p = d === 'base' ? lookPalette(t) : directionPalette(d);
  const m = measure(t, PAIRS, p); const bad = m.filter((x) => !x.ok);
  console.log(`${d} ${t}: ${m.length - bad.length}/${m.length} pass`);
  for (const x of bad) console.log(`   FAIL ${x.pair.kind} ${JSON.stringify(x.pair.fg)} on ${JSON.stringify(x.pair.bg)} = ${x.ratio.toFixed(2)} < ${x.min}`);
}
