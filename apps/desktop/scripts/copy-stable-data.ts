/**
 * IDX-1113: copy the stable data folder into the nightly data folder. Never moves or deletes the source.
 * Usage: COPY_STABLE_SOURCE=... COPY_STABLE_DEST=... node apps/desktop/scripts/copy-stable-data.ts (what Nightly had is set aside, not deleted)
 * With no paths set, it exits and does not touch the real chats folder. --real-folders opts in.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { appIdentity } from '../../../packages/protocol/src/config.ts';
import { CopyStableError, seedFromStable } from '../src/main/nightly/copy-stable.ts';
import { NIGHTLY_CHANNEL } from '../../../packages/protocol/src/config.ts';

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
let result: ReturnType<typeof seedFromStable>;
try {
  // Same safe path as the app (IDX-1113, 21 Nov): newest backup while the stable app is open, never the live database.
  result = seedFromStable(source, dest, { now: Date.now(), alive: (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } }, settingsFiles: NIGHTLY_CHANNEL.seedFiles });
} catch (err) {
  if (err instanceof CopyStableError) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }
  throw err;
}
process.stdout.write(`copied ${result.files.join(', ')} from ${result.name} (${result.source}); set aside: ${result.setAside ?? 'nothing'}\n`);
