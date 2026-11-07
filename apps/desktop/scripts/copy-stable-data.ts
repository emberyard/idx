/**
 * IDX-1113: copy the stable data folder into the nightly data folder. Never moves or deletes the source.
 * Usage: pnpm --dir apps/desktop exec tsx scripts/copy-stable-data.ts [--replace]
 * Folders default to ~/Library/Application Support/<dataDirName>. IDX_DATA_DIR is not read: this tool
 * always addresses the two real folders by name, so a test override cannot aim it at the wrong place
 * by accident. Pass absolute paths only in a test via COPY_STABLE_SOURCE and COPY_STABLE_DEST.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { appIdentity } from '../../../packages/protocol/src/config.ts';
import { copyStableData } from '../src/main/nightly/copy-stable.ts';

const home = join(homedir(), 'Library', 'Application Support');
const source = process.env.COPY_STABLE_SOURCE || join(home, appIdentity('prod').dataDirName);
const dest = process.env.COPY_STABLE_DEST || join(home, appIdentity('nightly').dataDirName);
const replace = process.argv.includes('--replace');
const result = copyStableData(source, dest, replace);
process.stdout.write(`copied ${result.copied.length}, kept ${result.kept.length}\n`);
