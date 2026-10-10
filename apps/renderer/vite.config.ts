import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defaultClientConditions } from 'vite';
import { defineConfig } from 'vitest/config';

// Dev port is provided by the desktop app; the default only applies to standalone `pnpm dev`.
const port = Number(process.env.IDX_RENDERER_PORT ?? 5174);

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  // Workspace packages resolve to their TS sources via the `@idx/source` condition.
  resolve: { conditions: ['@idx/source', ...defaultClientConditions] },
  server: { port, strictPort: true },
  build: { outDir: 'dist', target: 'chrome140' },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    restoreMocks: true,
  },
});
