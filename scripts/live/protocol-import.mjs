/**
 * IDX-1433: live harnesses read the protocol's word tables (packages/protocol/src/*.ts) with plain Node type stripping. Most of those files
 * import their neighbours as `./x.js` (the bundler maps that to `x.ts`; Node does not), so a static `import` of one of them crashes the whole
 * harness before it starts (live:display on dev after IDX-1441). `protocolModule('config-settings-look')` registers a resolve hook once that
 * maps a missing relative `.js` inside packages/protocol to its `.ts` file, then imports the module. config.ts itself needs none of this.
 */
import { register } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './lib.mjs';

let hooked = false;
const HOOK = `
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export async function resolve(spec, ctx, next) {
  if (spec.startsWith('.') && spec.endsWith('.js') && ctx.parentURL?.includes('/packages/protocol/')) {
    const ts = new URL(spec.slice(0, -3) + '.ts', ctx.parentURL);
    if (!existsSync(fileURLToPath(new URL(spec, ctx.parentURL))) && existsSync(fileURLToPath(ts))) return next(ts.href, ctx);
  }
  return next(spec, ctx);
}`;

/** Import packages/protocol/src/<name>.ts with its `./x.js` imports resolved to `./x.ts`. */
export async function protocolModule(name) {
  if (!hooked) { register(`data:text/javascript,${encodeURIComponent(HOOK)}`, import.meta.url); hooked = true; }
  return import(pathToFileURL(join(ROOT, 'packages/protocol/src', `${name}.ts`)).href);
}
