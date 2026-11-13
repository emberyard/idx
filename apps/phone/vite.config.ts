import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { build, defaultClientConditions, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { PRODUCT_NAME } from '../../packages/protocol/src/config.ts';
import { appearanceTestConfig } from '../../scripts/ci/appearance-checks.mjs';

/** Dev capture only: the real unpaired page is host HTML, not a route in this SPA. */
function pairPreview(): Plugin {
  const script = `import { pairPage } from ${JSON.stringify(fileURLToPath(new URL('../host/src/phone/pair-page.ts', import.meta.url)))}; process.stdout.write(pairPage('preview'));`;
  let html = '';
  const load = (): string => {
    if (html) return html;
    const ran = spawnSync(process.execPath, ['--conditions=@idx/source', '--experimental-strip-types', '--input-type=module', '-e', script], { encoding: 'utf8' });
    if (ran.status !== 0) throw new Error(ran.stderr || 'pair page did not render');
    html = ran.stdout;
    return html;
  };
  return {
    name: 'idx-phone-pair-preview',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0];
        if (path !== '/pair') return next();
        try {
          res.statusCode = 200;
          res.setHeader('content-type', 'text/html; charset=utf-8');
          res.end(load());
        } catch (err) {
          next(err);
        }
      });
    },
  };
}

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
  plugins: [pairPreview(), react(), homeScreen(), serviceWorker()],
  // Workspace packages resolve to their TS sources via the `@idx/source` condition.
  resolve: { conditions: ['@idx/source', ...defaultClientConditions] },
  // iOS 16.4+ Safari (Home Screen web apps get Web Push from 16.4).
  build: { outDir: 'dist', target: 'safari16', assetsDir: 'assets' },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    css: false,
    restoreMocks: true,
    ...appearanceTestConfig('apps/phone'), // IDX-1154: look-and-wording checks run in their own non-blocking job
  },
});
