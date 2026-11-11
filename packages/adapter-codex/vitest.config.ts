import { defineConfig } from 'vitest/config'
export default defineConfig({
  resolve: { conditions: ['@idx/source'] },
  ssr: { resolve: { conditions: ['@idx/source'] } },
  test: { include: ['src/**/*.test.ts', 'test/**/*.test.ts'] },
})
