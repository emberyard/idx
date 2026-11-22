import { createReadStream, existsSync, rmSync, writeFileSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { WebContentsView, type Session, type WebContents } from 'electron';
import { APP_SCHEME } from '@idx/protocol/config-desktop';
import type { Log } from '../log';
import { APP_MIGRATE_URL, planAppFile, storageToCopy } from './plan';

/** IDX-1336: serves the built renderer as `idx-app://app/…` on the app windows' session. Call once, after ready. */
export function installAppProtocol(s: Session, root: string): void {
  s.protocol.handle(APP_SCHEME.scheme, async (request) => {
    const plan = await planAppFile({
      method: request.method, url: request.url, root,
      realpath: (p) => realpath(p),
      isFile: async (p) => (await stat(p)).isFile(),
    });
    if (plan.inline !== undefined) return new Response(request.method === 'HEAD' ? null : plan.inline, { status: plan.status, headers: plan.headers });
    if (!plan.path || request.method === 'HEAD') return new Response(null, { status: plan.status, headers: plan.headers });
    return new Response(Readable.toWeb(createReadStream(plan.path)) as ReadableStream<Uint8Array>, { status: plan.status, headers: plan.headers });
  });
}

const READ_ALL = 'JSON.stringify(Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => { const k = localStorage.key(i); return [k, localStorage.getItem(k)]; })))';

/** Reads every localStorage key of the page `wc` has loaded. */
async function readAll(wc: WebContents): Promise<Record<string, string>> {
  const raw: unknown = await wc.executeJavaScript(READ_ALL, true);
  const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : {};
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
}

const sandboxed = (webSecurity: boolean) => new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity } });

/**
 * IDX-1336: the window's settings, drafts and layout (localStorage) were kept under the old file:// origin. Once, before the first app
 * window opens, every key the new origin does not have yet is copied over. Detached views (no window, so closing one never counts as
 * "all windows closed" and quits the app), no preload. With the fuse off a file:// document may not open localStorage, so the old side
 * is a script-free page IDX writes itself (CSP default-src 'none') in a view with web security off; only main's read runs in it.
 * Failure is logged and tried again next launch.
 */
export async function migrateRendererStorage(o: { dataDir: string; log: Log }): Promise<void> {
  const marker = join(o.dataDir, APP_SCHEME.migratedMarker);
  if (existsSync(marker)) return;
  const page = join(o.dataDir, APP_SCHEME.migratePage);
  const oldView = sandboxed(false);
  const newView = sandboxed(true);
  try {
    writeFileSync(page, '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'"><title></title>', { mode: 0o600 });
    await oldView.webContents.loadURL(pathToFileURL(page).href);
    const old = await readAll(oldView.webContents);
    await newView.webContents.loadURL(APP_MIGRATE_URL);
    const copy = storageToCopy(old, await readAll(newView.webContents));
    if (Object.keys(copy).length > 0) {
      await newView.webContents.executeJavaScript(`(() => { const d = ${JSON.stringify(copy)}; for (const k of Object.keys(d)) localStorage.setItem(k, d[k]); return true; })()`, true);
    }
    writeFileSync(marker, `${new Date().toISOString()} copied ${Object.keys(copy).length} of ${Object.keys(old).length}\n`, { mode: 0o600 });
    o.log('info', `renderer storage moved to ${APP_SCHEME.scheme}: ${Object.keys(copy).length} of ${Object.keys(old).length} keys`);
  } catch (err) {
    o.log('warn', `renderer storage move failed (tried again next launch): ${String(err)}`);
  } finally {
    for (const v of [oldView, newView]) if (!v.webContents.isDestroyed()) v.webContents.close();
    rmSync(page, { force: true });
  }
}
