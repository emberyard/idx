import { readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';

const here = import.meta.dirname;
// Resolve workspace packages (@idx/*) from TypeScript source, like every other package in the repo.
const conditions = ['@idx/source', 'node', 'import', 'module', 'default'];

// electron-vite 5 targets Vite ≤ 7 and injects its externals via `rollupOptions`, which Vite 8
// (rolldown) drops when merging. Declare them explicitly on `rolldownOptions` instead.
const pkg = JSON.parse(readFileSync(resolve(here, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
const deps = Object.keys(pkg.dependencies ?? {});
const nodeBuiltins = builtinModules.flatMap((m) => [m, `node:${m}`]);
const electronExternal = ['electron', /^electron\/.+/];
const depExternal = deps.length > 0 ? [...deps, new RegExp(`^(${deps.join('|')})/.+`)] : [];

export default defineConfig({
  main: {
    resolve: { conditions },
    ssr: { resolve: { conditions } },
    build: {
      sourcemap: true, // IDX-774: file-level coverage maps the built main bundle back to source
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
      sourcemap: true, // IDX-774: same map for the preload bundle
      // Sandboxed preload can only require('electron'); bundle everything else.
      externalizeDeps: false,
      rolldownOptions: {
        // IDX-1359: page-addresses is the Browser pane's isolated-world preload (maps file:// addresses a local page's script sets).
        input: { index: resolve(here, 'src/preload/index.ts'), 'page-addresses': resolve(here, 'src/preload/page-addresses.ts') },
        external: electronExternal,
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
});
