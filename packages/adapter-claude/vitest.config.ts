import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['@idx/source'] },
  // Node/SSR resolution must also prefer source, or tests read a stale protocol dist before `pnpm build` runs.
  ssr: { resolve: { conditions: ['@idx/source'] } },
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
