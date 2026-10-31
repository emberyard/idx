/**
 * Writes src/notices/third-party-notices.json (IDX-33) from the installed production tree. Runs on `pnpm build`;
 * the output is committed and only rewritten when it changed, so a rebuild never dirties the tree.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectNotices, serialiseNotices } from '../src/notices/collect.ts';
import { NOTICES_ROOTS, NOTICES_EXTRA, NOTICES_VENDORED } from '../src/notices/roots.ts';

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(desktop, 'src/notices/third-party-notices.json');
const next = serialiseNotices(collectNotices({ roots: NOTICES_ROOTS.map((r) => join(desktop, r)), extra: [...NOTICES_EXTRA], vendored: NOTICES_VENDORED.map((v) => ({ ...v, dir: join(desktop, v.dir) })) }));
if (!existsSync(out) || readFileSync(out, 'utf8') !== next) {
  writeFileSync(`${out}.tmp`, next);
  renameSync(`${out}.tmp`, out);
  console.log(`third-party notices: wrote ${out}`);
} else console.log('third-party notices: up to date');
