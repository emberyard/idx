import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toCss } from './css.ts';
import { directionsCss } from './directions.ts';

const out = resolve(dirname(fileURLToPath(import.meta.url)), '../dist/tokens.css');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, toCss());
console.log(`tokens: wrote ${out}`);

// Design v4 study: the lab-only direction variants (imported by the lab preview, never by a window).
const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../dist/directions.css');
writeFileSync(dir, directionsCss());
console.log(`tokens: wrote ${dir}`);
