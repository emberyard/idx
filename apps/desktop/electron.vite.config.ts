import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';

const here = import.meta.dirname;
// Resolve workspace packages (@idx/*) from TypeScript source, like every other package in the repo.
const conditions = ['@idx/source', 'node', 'import', 'module', 'default'];
// Until subsystem A's RPC client is merged, build against a typed stand-in (see rpc-fallback.ts).
const rpcSource = resolve(here, '../../packages/protocol/src/rpc/index.ts');
const alias = existsSync(rpcSource) ? [] : [{ find: '@idx/protocol/rpc', replacement: resolve(here, 'src/main/host/rpc-fallback.ts') }];

export default defineConfig({
  main: {
    resolve: { conditions, alias },
    ssr: { resolve: { conditions } },
    build: {
      externalizeDeps: true,
      rollupOptions: { input: { index: resolve(here, 'src/main/index.ts') } },
    },
  },
  preload: {
    resolve: { conditions },
    ssr: { resolve: { conditions } },
    build: {
      // Sandboxed preload can only require('electron'); bundle everything else.
      externalizeDeps: false,
      rollupOptions: {
        input: { index: resolve(here, 'src/preload/index.ts') },
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
});
