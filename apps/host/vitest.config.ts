import { defineConfig } from 'vitest/config';

const conditions = ['@idx/source', 'node', 'import', 'module', 'default'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: { setupFiles: [new URL('../../scripts/test/scrub-agent-env.ts', import.meta.url).pathname], environment: 'node', include: ['test/**/*.test.ts', 'src/**/*.test.ts'], pool: 'forks' },
});
