import { existsSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';

const here = import.meta.dirname;
// Resolve workspace packages (@idx/*) from TypeScript source, like every other package in the repo.
const conditions = ['@idx/source', 'node', 'import', 'module', 'default'];
// Until subsystem A's RPC client is merged, build against a typed stand-in (see rpc-fallback.ts).
const rpcSource = resolve(here, '../../packages/protocol/src/rpc/index.ts');
const alias = existsSync(rpcSource) ? [] : [{ find: '@idx/protocol/rpc', replacement: resolve(here, 'src/main/host/rpc-fallback.ts') }];

// electron-vite 5 targets Vite ≤ 7 and injects its externals via `rollupOptions`, which Vite 8
// (rolldown) drops when merging. Declare them explicitly on `rolldownOptions` instead.
const pkg = JSON.parse(readFileSync(resolve(here, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
const deps = Object.keys(pkg.dependencies ?? {});
const nodeBuiltins = builtinModules.flatMap((m) => [m, `node:${m}`]);
const electronExternal = ['electron', /^electron\/.+/];
const depExternal = deps.length > 0 ? [...deps, new RegExp(`^(${deps.join('|')})/.+`)] : [];

export default defineConfig({
  main: {
    resolve: { conditions, alias },
    ssr: { resolve: { conditions } },
    build: {
      externalizeDeps: false,
      rolldownOptions: {
        input: { index: resolve(here, 'src/main/index.ts') },
        external: [...electronExternal, ...nodeBuiltins, ...depExternal],
      },
    },
  },
  preload: {
    resolve: { conditions },
    ssr: { resolve: { conditions } },
    build: {
      // Sandboxed preload can only require('electron'); bundle everything else.
      externalizeDeps: false,
      rolldownOptions: {
        input: { index: resolve(here, 'src/preload/index.ts') },
        external: electronExternal,
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
});
