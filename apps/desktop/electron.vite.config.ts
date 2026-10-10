import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';

const here = import.meta.dirname;
// Resolve workspace packages (@idx/*) from TypeScript source, like every other package in the repo.
const conditions = ['@idx/source', 'node', 'import', 'module', 'default'];

export default defineConfig({
  main: {
    resolve: { conditions },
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
