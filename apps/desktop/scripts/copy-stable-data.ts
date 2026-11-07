/**
 * IDX-1113: copy the stable data folder into the nightly data folder. Never moves or deletes the source.
 * Usage: COPY_STABLE_SOURCE=... COPY_STABLE_DEST=... pnpm --dir apps/desktop exec tsx scripts/copy-stable-data.ts [--replace]
 * With no paths set, it exits and does not touch the real chats folder. --real-folders opts in.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { appIdentity } from '../../../packages/protocol/src/config.ts';
import { CopyStableError, copyStableData } from '../src/main/nightly/copy-stable.ts';

const allowReal = process.argv.includes('--real-folders');
const home = join(homedir(), 'Library', 'Application Support');
const source = process.env.COPY_STABLE_SOURCE || (allowReal ? join(home, appIdentity('prod').dataDirName) : '');
const dest = process.env.COPY_STABLE_DEST || (allowReal ? join(home, appIdentity('nightly').dataDirName) : '');
const nightlyName = appIdentity('nightly').dataDirName;
const stableName = appIdentity('prod').dataDirName;
const devName = appIdentity('dev').dataDirName;
if (!source || !dest) {
  process.stderr.write(`Refusing to touch the real chats folder. A copy reads ${stableName} and writes ${nightlyName}. It does not read ${devName}. Set COPY_STABLE_SOURCE and COPY_STABLE_DEST to two scratch folders, or pass --real-folders when you mean it.\n`);
  process.exit(2);
}
const replace = process.argv.includes('--replace');
let result: { copied: string[]; kept: string[] };
try {
  result = copyStableData(source, dest, replace);
} catch (err) {
  if (err instanceof CopyStableError) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }
  throw err;
}
process.stdout.write(`copied ${result.copied.length}, kept ${result.kept.length}\n`);
