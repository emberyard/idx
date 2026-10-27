import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defaultClientConditions, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { PRODUCT_NAME } from '../../packages/protocol/src/config.ts';

/**
 * IDX-624: the Home Screen bits made at build time (nothing generated is committed): the web app manifest (name from
 * PRODUCT_NAME) and the app icon, copied from the desktop app's master icon.
 */
function homeScreen(): Plugin {
  return {
    name: 'idx-phone-home-screen',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'icon.png', source: readFileSync(new URL('../desktop/build/icon-master.png', import.meta.url)) });
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.webmanifest',
        source: JSON.stringify({
          name: PRODUCT_NAME, short_name: PRODUCT_NAME, start_url: '/', scope: '/', display: 'standalone',
          icons: [{ src: '/icon.png', sizes: '1024x1024', type: 'image/png', purpose: 'any' }],
        }),
      });
    },
    transformIndexHtml: (html) => html.replaceAll('%PRODUCT_NAME%', PRODUCT_NAME),
  };
}

export default defineConfig({
  base: '/',
  plugins: [react(), homeScreen()],
  // Workspace packages resolve to their TS sources via the `@idx/source` condition.
  resolve: { conditions: ['@idx/source', ...defaultClientConditions] },
  // iOS 16.4+ Safari (Home Screen web apps get Web Push from 16.4).
  build: { outDir: 'dist', target: 'safari16', assetsDir: 'assets' },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    css: false,
    restoreMocks: true,
  },
});
