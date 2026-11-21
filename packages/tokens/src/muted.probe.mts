import { measure, PAIRS } from './contrast.ts';
import { directionPalette } from './directions.ts';
const oklch = (l: number) => `oklch(${l} 0.0015 85)`;
for (const l of [0.80, 0.76, 0.74, 0.72, 0.70]) {
  const p = directionPalette('b');
  p.colors.dark = { ...p.colors.dark, 'muted-foreground': oklch(l), 'subtle-foreground': oklch(l - 0.02), 'sidebar-muted-foreground': oklch(l - 0.02), 'sidebar-subtle-foreground': oklch(l - 0.04) };
  const bad = measure('dark', PAIRS, p).filter((x) => !x.ok);
  console.log(`muted ${l}: ${bad.length} fail`); for (const x of bad.slice(0, 8)) console.log('   ', JSON.stringify(x.pair.fg), 'on', JSON.stringify(x.pair.bg), x.ratio.toFixed(2));
}
