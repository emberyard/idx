import { defineConfig } from 'vitest/config'
export default defineConfig({
  resolve: { conditions: ['@idx/source'] },
  ssr: { resolve: { conditions: ['@idx/source'] } },
  test: { globalSetup: [new URL('../../scripts/test/run-tmpdir.ts', import.meta.url).pathname], setupFiles: [new URL('../../scripts/test/scrub-agent-env.ts', import.meta.url).pathname], include: ['src/**/*.test.ts', 'test/**/*.test.ts'] },
})
