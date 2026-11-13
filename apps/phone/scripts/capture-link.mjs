/**
 * Capture the phone link screens at a real 390x844 CSS viewport.
 * Headless Chrome's window is at least 500 px wide and a plain screenshot
 * crops the left 390 of that wider layout. Device metrics force the layout
 * width. The shot is refused unless the page's scroll width is exactly 390.
 *
 * Usage: node apps/phone/scripts/capture-link.mjs <origin> <outDir>
 * origin is a Vite preview, for example http://127.0.0.1:5198
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const WIDTH = 390;
const HEIGHT = 844;
const SCENES = ['link', 'passkey', 'reduced'];
const THEMES = ['dark', 'light'];

const origin = process.argv[2];
const outDir = process.argv[3];
if (!origin || !outDir) {
  console.error('usage: node apps/phone/scripts/capture-link.mjs <origin> <outDir>');
  process.exit(2);
}

function chromeBin() {
  return process.env.CHROME_BIN
    ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
}

function cdp(ws) {
  const waiters = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && waiters.has(msg.id)) {
      const done = waiters.get(msg.id);
      waiters.delete(msg.id);
      done(msg);
    }
  });
  let id = 0;
  return (method, params, sessionId) => new Promise((resolve, reject) => {
    id += 1;
    const mine = id;
    waiters.set(mine, (msg) => {
      if (msg.error) reject(new Error(`${method}: ${msg.error.message}`));
      else resolve(msg.result);
    });
    ws.send(JSON.stringify({ id: mine, method, params: params ?? {}, ...(sessionId ? { sessionId } : {}) }));
  });
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  const profile = join(tmpdir(), `idx-capture-${process.pid}`);
  const port = 9222 + (process.pid % 1000);
  const child = spawn(chromeBin(), [
    '--headless=new',
    '--disable-gpu',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--hide-scrollbars',
    'about:blank',
  ], { stdio: 'ignore' });
  const kill = () => { try { child.kill('SIGTERM'); } catch { /* gone */ } };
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
    const call = cdp(ws);
    const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
    const sessionCall = (method, params) => call(method, params, sessionId);
    await sessionCall('Page.enable');
    await sessionCall('Runtime.enable');
    await sessionCall('Emulation.setDeviceMetricsOverride', {
      width: WIDTH,
      height: HEIGHT,
      deviceScaleFactor: 1,
      mobile: true,
    });
    for (const scene of SCENES) {
      for (const theme of THEMES) {
        await sessionCall('Page.navigate', { url: `${origin}/?preview=${scene}&theme=${theme}` });
        await new Promise((r) => setTimeout(r, 700));
        const measured = await sessionCall('Runtime.evaluate', {
          expression: 'document.documentElement.scrollWidth',
          returnByValue: true,
        });
        const scrollWidth = measured.result?.value;
        if (scrollWidth !== WIDTH) {
          throw new Error(`${scene} ${theme}: documentElement.scrollWidth is ${scrollWidth}, expected ${WIDTH}`);
        }
        const shot = await sessionCall('Page.captureScreenshot', { format: 'png' });
        const file = join(outDir, `${scene}-${theme}.png`);
        writeFileSync(file, Buffer.from(shot.data, 'base64'));
        console.log(file);
      }
    }
    ws.close();
  } finally {
    kill();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
