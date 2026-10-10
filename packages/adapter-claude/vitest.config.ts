import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['@idx/source'] },
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
