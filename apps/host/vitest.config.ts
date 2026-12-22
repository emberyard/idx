import { defineConfig } from 'vitest/config';

const conditions = ['@idx/source', 'node', 'import', 'module', 'default'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: { globalSetup: [new URL('../../scripts/test/run-tmpdir.ts', import.meta.url).pathname], setupFiles: [new URL('../../scripts/test/scrub-agent-env.ts', import.meta.url).pathname], environment: 'node', include: ['test/**/*.test.ts', 'src/**/*.test.ts'], pool: 'forks' },
});
