import { defineConfig } from 'vitest/config';

const conditions = ['@idx/source', 'node', 'import', 'module', 'default'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: { environment: 'node', include: ['test/**/*.test.ts', 'src/**/*.test.ts'], pool: 'forks' },
});
