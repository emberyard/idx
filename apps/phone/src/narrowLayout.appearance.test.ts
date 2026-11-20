/**
 * Render the phone shots at 320 and 360 (dark and light) and fail when the page
 * overflows sideways, a button's text leaves its pill, or the message field is under 160 px.
 * Listed in scripts/ci/appearance-checks.json so the appearance job runs it.
 * The browser is the one Playwright installs. Set CHROME_PATH only to point at another binary.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(join(process.cwd(), '../renderer/package.json'));
const { chromium } = require('playwright-core') as { chromium: { launch(opts: { executablePath?: string; headless: boolean }): Promise<{ newPage(): Promise<{ setViewportSize(s: { width: number; height: number }): Promise<void>; goto(u: string, o: { waitUntil: string }): Promise<void>; waitForSelector(s: string): Promise<void>; evaluate<T>(fn: () => T): Promise<T>; close(): Promise<void> }>; close(): Promise<void> }> } };

const SCENES = [
  'approval', 'empty', 'one', 'error', 'queued', 'offline', 'resultfail', 'bare', 'running', 'serious',
  'comments', 'changes', 'usage', 'done',
  'ship-changed', 'ship-pending', 'ship-passing', 'ship-failing', 'ship-merged', 'ship-held',
];
const WIDTHS = [320, 360];
const THEMES = ['dark', 'light'] as const;

let server: ViteDevServer;
let base: string;

beforeAll(async () => {
  server = await createServer({ configFile: join(process.cwd(), 'vite.config.ts'), server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const addr = server.httpServer?.address();
  if (!addr || typeof addr === 'string') throw new Error('phone vite did not bind a port');
  base = `http://127.0.0.1:${addr.port}`;
}, 60_000);

afterAll(async () => { await server?.close(); });

describe('phone shots at 320 and 360', () => {
  it('no sideways overflow, no text outside a button, message field at least 160 px', async () => {
    const executablePath = process.env.CHROME_PATH;
    let browser;
    try {
      browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`No browser for the narrow-width check. The appearance job installs Playwright's browser; locally set CHROME_PATH or install that browser. ${msg}`);
    }
    const failures: string[] = [];
    try {
      const page = await browser.newPage();
      for (const theme of THEMES) {
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 800 });
          for (const scene of SCENES) {
            await page.goto(`${base}/shots/index.html?s=${scene}&theme=${theme}`, { waitUntil: 'networkidle' });
            await page.waitForSelector('#root');
            const problems = await page.evaluate(() => {
              const out: string[] = [];
              const skip = (el: Element) => !!el.closest('pre, code, .diff, .ship-report, .output, .detail');
              const nodes = [...document.body.querySelectorAll('body *')];
              for (const el of nodes) {
                if (skip(el)) continue;
                const r = el.getBoundingClientRect();
                if (r.width < 1 || r.height < 1) continue;
                if (r.right > window.innerWidth + 1 || r.left < -1) out.push(`overflow ${el.tagName}.${el.className}`.slice(0, 140));
              }
              for (const b of document.querySelectorAll('button, a.btn')) {
                const br = b.getBoundingClientRect();
                if (br.width < 1) continue;
                if (b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1) out.push(`button clip "${(b.textContent ?? '').trim().slice(0, 40)}"`);
              }
              const field = document.querySelector('textarea');
              // A message box hidden on purpose (a request waits: Reply instead opens it, #1068) has no field to measure.
              if (field && field.getClientRects().length > 0) {
                const w = field.getBoundingClientRect().width;
                if (w < 160) out.push(`field ${Math.round(w)}px`);
                const empty = !(field as HTMLTextAreaElement).value;
                if (empty) {
                  const cs = getComputedStyle(field);
                  const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
                  const line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
                  if (field.scrollHeight > pad + line * 1.6) out.push('placeholder wraps');
                }
              }
              return out.slice(0, 8);
            });
            for (const p of problems) failures.push(`${scene} ${theme} ${width}: ${p}`);
          }
        }
      }
    } finally {
      await browser.close();
    }
    expect(failures).toEqual([]);
  }, 180_000);
});
