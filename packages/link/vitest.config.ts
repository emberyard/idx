import { defineConfig } from 'vitest/config';
import { appearanceTestConfig } from '../../scripts/ci/appearance-checks.mjs';

const conditions = ['@idx/source', 'node', 'import', 'module', 'default'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: { environment: 'node', include: ['test/**/*.test.ts'], ...appearanceTestConfig('packages/link') },
});
