import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defaultClientConditions } from 'vite';
import { defineConfig } from 'vitest/config';
import { RENDERER_DEV_PORT } from '../../packages/protocol/src/config.ts';

// The desktop's dev default (IDX_RENDERER_URL overrides it there) is RENDERER_DEV_PORT.
const port = Number(process.env.IDX_RENDERER_PORT ?? RENDERER_DEV_PORT);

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
