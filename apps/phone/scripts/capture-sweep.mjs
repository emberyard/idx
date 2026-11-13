/**
 * Capture every phone preview scene at a real CSS viewport.
 * Headless Chrome's window is at least 500 px wide; device metrics force the layout width.
 * A shot is refused unless documentElement.scrollWidth equals that width.
 *
 * Usage: node apps/phone/scripts/capture-sweep.mjs <origin> <outDir>
 * origin is a Vite dev server, for example http://127.0.0.1:5199
 * Writes PNGs to outDir and a probe report to IDX_PROBE (default /tmp/idx-1193-probe.json).
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SIZES = [
  { name: '390', width: 390, height: 844, top: 47, bottom: 34 },
  { name: '430', width: 430, height: 932, top: 59, bottom: 34 },
];
const THEMES = ['dark', 'light'];
/** Keep in step with PREVIEW_SCENES in src/preview.ts, plus the host pair form. */
const ALL_SCENES = [
  'needs', 'quiet', 'inbox-empty', 'inbox-many', 'inbox-mixed', 'running', 'error', 'search',
  'offline', 'asleep', 'pair', 'pair-form', 'queued', 'update',
  'projects', 'folder', 'project', 'new-project',
  'chat', 'tools', 'mode', 'steps', 'chat-streaming', 'chat-stopped', 'chat-error',
  'approve-low', 'approve-medium', 'approve-high', 'question', 'plan',
  'sheet', 'bypass', 'changes',
  'settings', 'settings-offline', 'alerts', 'alerts-on', 'usage',
];
/** Optional comma list, for example IDX_SCENES=chat-error,plan. */
const only = (process.env.IDX_SCENES ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const SCENES = only.length ? ALL_SCENES.filter((s) => only.includes(s)) : ALL_SCENES;
const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

const origin = process.argv[2];
const outDir = process.argv[3];
if (!origin || !outDir) {
  console.error('usage: node apps/phone/scripts/capture-sweep.mjs <origin> <outDir>');
  process.exit(2);
}

function chromeBin() {
  return process.env.CHROME_BIN
    ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
}

function cdp(ws) {
  const waiters = new Map();
  const listeners = new Set();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && waiters.has(msg.id)) {
      const done = waiters.get(msg.id);
      waiters.delete(msg.id);
      done(msg);
    } else if (msg.method) {
      for (const fn of listeners) fn(msg);
    }
  });
  let id = 0;
  const call = (method, params, sessionId) => new Promise((resolve, reject) => {
    id += 1;
    const mine = id;
    waiters.set(mine, (msg) => {
      if (msg.error) reject(new Error(`${method}: ${msg.error.message}`));
      else resolve(msg.result);
    });
    ws.send(JSON.stringify({ id: mine, method, params: params ?? {}, ...(sessionId ? { sessionId } : {}) }));
  });
  return { call, on(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
}

function waitForLoad(on) {
  return new Promise((resolve) => {
    const off = on((msg) => {
      if (msg.method === 'Page.loadEventFired') {
        off();
        resolve();
      }
    });
    setTimeout(() => { off(); resolve(); }, 8000);
  });
}

function sceneUrl(scene, theme) {
  if (scene === 'pair-form') return `${origin}/pair?theme=${theme}`;
  const q = scene === 'search' ? '&q=inbox' : '';
  return `${origin}/?preview=${scene}&theme=${theme}${q}`;
}

const PREPARE = `(() => {
  const scene = document.documentElement.dataset.preview || '';
  if (scene === 'steps' || location.search.includes('preview=steps')) {
    document.querySelectorAll('details.work').forEach((d) => { d.open = true; });
    const thread = document.querySelector('[data-testid=thread]');
    const fold = document.querySelector('details.work');
    if (thread && fold) {
      const top = fold.getBoundingClientRect().top - thread.getBoundingClientRect().top + thread.scrollTop - 24;
      thread.scrollTop = Math.max(0, top);
    }
  }
  if (scene === 'settings' || scene === 'settings-offline') {
    const summary = document.querySelector('[data-testid=mac-details] summary');
    if (summary) summary.click();
  }
  return scene || location.pathname;
})()`;

const PROBE = `(() => {
  const issues = [];
  const root = document.documentElement;
  const vw = root.clientWidth;
  const vh = root.clientHeight;
  const sel = 'button, a, summary, input, textarea, select, [role="button"], [role="switch"], [role="tab"]';
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    if (r.bottom < 0 || r.top > vh) continue;
    if (r.width < 44 || r.height < 44) {
      const text = (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 48);
      issues.push({ kind: 'touch', text, w: Math.round(r.width), h: Math.round(r.height) });
    }
  }
  const lum = (c) => {
    const m = String(c).match(/rgba?\\(([\\d.]+),\\s*([\\d.]+),\\s*([\\d.]+)/);
    if (!m) return null;
    const f = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(+m[1]) + 0.7152 * f(+m[2]) + 0.0722 * f(+m[3]);
  };
  const bgOf = (el) => {
    let n = el;
    while (n && n !== document) {
      const c = getComputedStyle(n).backgroundColor;
      const m = String(c).match(/rgba?\\(([\\d.]+),\\s*([\\d.]+),\\s*([\\d.]+)(?:,\\s*([\\d.]+))?/);
      if (m && (m[4] === undefined || +m[4] > 0.9)) return c;
      n = n.parentElement;
    }
    return getComputedStyle(document.body).backgroundColor;
  };
  const seen = new Set();
  for (const el of document.querySelectorAll('h1,h2,p,button,a,label,summary,li,span,dt,dd,textarea')) {
    if (issues.length > 60) break;
    const text = (el.innerText || '').trim();
    if (!text || text.length > 80) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.top > vh) continue;
    const key = text.slice(0, 32);
    if (seen.has(key)) continue;
    seen.add(key);
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || +cs.opacity === 0) continue;
    const L1 = lum(cs.color);
    const L2 = lum(bgOf(el));
    if (L1 == null || L2 == null) continue;
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const big = parseFloat(cs.fontSize) >= 24 || cs.fontWeight >= 700;
    if (ratio < (big ? 3 : 4.5)) issues.push({ kind: 'contrast', text: key, ratio: Math.round(ratio * 100) / 100, color: cs.color });
  }
  let clip = 0;
  for (const el of document.querySelectorAll('h1,button,.card,.composer,.sheet,.tabbar,.dock')) {
    const r = el.getBoundingClientRect();
    if (r.width < 1) continue;
    if (r.right > vw + 1 || r.left < -1) clip += 1;
  }
  if (clip) issues.push({ kind: 'clip', n: clip });
  return { scrollWidth: root.scrollWidth, clientWidth: vw, issues: issues.slice(0, 40) };
})()`;

async function main() {
  mkdirSync(outDir, { recursive: true });
  const profile = join(tmpdir(), `idx-sweep-${process.pid}`);
  const port = 9222 + (process.pid % 1000);
  const child = spawn(chromeBin(), [
    '--headless=new',
    '--disable-gpu',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    'about:blank',
  ], { stdio: 'ignore' });
  const kill = () => { try { child.kill('SIGTERM'); } catch { /* gone */ } };
  const probe = [];
  try {
    let version;
    for (let i = 0; i < 50; i++) {
      try {
        version = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json());
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    if (!version) throw new Error('chrome did not open a debug port');
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('cdp socket failed')), { once: true });
    });
    const { call, on } = cdp(ws);
    const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
    const sessionCall = (method, params) => call(method, params, sessionId);
    await sessionCall('Page.enable');
    await sessionCall('Runtime.enable');
    await sessionCall('Emulation.setUserAgentOverride', { userAgent: UA });
    let safeArea = true;
    for (const size of SIZES) {
      await sessionCall('Emulation.setDeviceMetricsOverride', {
        width: size.width,
        height: size.height,
        deviceScaleFactor: 1,
        mobile: true,
      });
      if (safeArea) {
        try {
          await sessionCall('Emulation.setSafeAreaInsetsOverride', {
            insets: { top: size.top, left: 0, bottom: size.bottom, right: 0 },
          });
        } catch (err) {
          safeArea = false;
          console.error(`safe-area override unavailable: ${err instanceof Error ? err.message : err}`);
        }
      }
      for (const theme of THEMES) {
        await sessionCall('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-color-scheme', value: theme }],
        });
        for (const scene of SCENES) {
          const loaded = waitForLoad(on);
          await sessionCall('Page.navigate', { url: sceneUrl(scene, theme) });
          await loaded;
          await sessionCall('Runtime.evaluate', {
            expression: `new Promise((resolve) => {
              const start = Date.now();
              const tick = () => {
                const root = document.getElementById('root') || document.body;
                const text = (root && root.innerText) || '';
                const ready = text.trim().length > 0 && !root.querySelector('[data-testid=skeleton], .skeleton');
                if (ready || Date.now() - start > 5000) resolve(text.slice(0, 80));
                else setTimeout(tick, 50);
              };
              setTimeout(tick, 80);
            })`,
            awaitPromise: true,
          });
          if (scene === 'chat-streaming') {
            await sessionCall('Runtime.evaluate', {
              expression: `new Promise((resolve) => {
                const start = Date.now();
                const tick = () => {
                  if (document.body.innerText.includes('Deny on the left') || Date.now() - start > 4000) resolve(true);
                  else setTimeout(tick, 50);
                };
                tick();
              })`,
              awaitPromise: true,
            });
          }
          await sessionCall('Runtime.evaluate', { expression: PREPARE, returnByValue: true });
          const measured = await sessionCall('Runtime.evaluate', { expression: PROBE, returnByValue: true });
          const value = measured.result?.value ?? {};
          const scrollWidth = value.scrollWidth;
          if (scrollWidth !== size.width) {
            throw new Error(`${scene} ${size.name} ${theme}: documentElement.scrollWidth is ${scrollWidth}, expected ${size.width}`);
          }
          probe.push({ scene, size: size.name, theme, issues: value.issues ?? [] });
          const shot = await sessionCall('Page.captureScreenshot', { format: 'png' });
          const file = join(outDir, `${scene}-${size.name}-${theme}.png`);
          writeFileSync(file, Buffer.from(shot.data, 'base64'));
          console.log(file);
        }
      }
    }
    ws.close();
  } finally {
    kill();
    const probePath = process.env.IDX_PROBE ?? '/tmp/idx-1193-probe.json';
    writeFileSync(probePath, JSON.stringify(probe, null, 2));
    console.error(`probe ${probePath}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
