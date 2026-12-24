import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { build, defaultClientConditions, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { PRODUCT_NAME } from '../../packages/protocol/src/config.ts';
import { MAX_WORKERS } from '../../scripts/test/max-workers.mjs';

/**
 * IDX-624: the Home Screen bits made at build time (nothing generated is committed): the web app manifest (name from
 * PRODUCT_NAME) and the app icon, copied from the iPhone app icon (IDX-1712: the Flock mark, a full-bleed square with no alpha, so the Home Screen does not draw white corners).
 */
function homeScreen(): Plugin {
  return {
    name: 'idx-phone-home-screen',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'icon.png', source: readFileSync(new URL('../mobile/assets/icon.png', import.meta.url)) });
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.webmanifest',
        source: JSON.stringify({
          name: PRODUCT_NAME, short_name: PRODUCT_NAME, start_url: '/', scope: '/', display: 'standalone',
          share_target: { action: '/', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } },
          icons: [{ src: '/icon.png', sizes: '1024x1024', type: 'image/png', purpose: 'any' }],
        }),
      });
    },
    transformIndexHtml: (html) => html.replaceAll('%PRODUCT_NAME%', PRODUCT_NAME),
  };
}

/**
 * IDX-624 S2: the service worker, at the root so its scope is the whole app (`/sw.js`). Built on its own as one classic script
 * (IIFE, no imports): as a chunk of the app build it shared `sw-logic` with the page and became an ES module, which a classic
 * service worker cannot run. Build only.
 */
function serviceWorker(): Plugin {
  return {
    name: 'idx-phone-service-worker',
    apply: 'build',
    async closeBundle() {
      await build({
        configFile: false, logLevel: 'warn',
        build: {
          outDir: fileURLToPath(new URL('./dist', import.meta.url)), emptyOutDir: false, target: 'safari16', minify: true,
          lib: { entry: fileURLToPath(new URL('./src/sw.ts', import.meta.url)), formats: ['iife'], name: 'idxServiceWorker', fileName: () => 'sw.js' },
        },
      });
    },
  };
}

export default defineConfig({
  base: '/',
  plugins: [react(), homeScreen(), serviceWorker()],
  // Workspace packages resolve to their TS sources via the `@idx/source` condition.
  resolve: { conditions: ['@idx/source', ...defaultClientConditions] },
  // iOS 16.4+ Safari (Home Screen web apps get Web Push from 16.4).
  build: { outDir: 'dist', target: 'safari16', assetsDir: 'assets' },
  test: {
    maxWorkers: MAX_WORKERS,
    globalSetup: [new URL('../../scripts/test/run-tmpdir.ts', import.meta.url).pathname],
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    css: false,
    restoreMocks: true,
  },
});
