// Yantra needed `chmod +x` on node-pty's macOS spawn-helper; pnpm can drop the exec bit.
import { createRequire } from 'node:module'
import { chmodSync, existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
let root
try { root = dirname(require.resolve('node-pty/package.json')) } catch { process.exit(0) }
const prebuilds = join(root, 'prebuilds')
if (existsSync(prebuilds)) {
  for (const dir of readdirSync(prebuilds)) {
    const helper = join(prebuilds, dir, 'spawn-helper')
    if (existsSync(helper)) chmodSync(helper, 0o755)
  }
}
