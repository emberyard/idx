import { defineConfig } from 'vitest/config'
import { WORKERS } from '../../scripts/test/max-workers.mjs';
export default defineConfig({
  resolve: { conditions: ['@idx/source'] },
  ssr: { resolve: { conditions: ['@idx/source'] } },
  test: { ...WORKERS, globalSetup: [new URL('../../scripts/test/run-tmpdir.ts', import.meta.url).pathname], setupFiles: [new URL('../../scripts/test/scrub-agent-env.ts', import.meta.url).pathname], include: ['src/**/*.test.ts', 'test/**/*.test.ts'] },
})
