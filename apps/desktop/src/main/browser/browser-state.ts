import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { BROWSER, BROWSER_THROTTLE, type BrowserThrottleId } from '@idx/protocol/config';
import { IPC_LIMITS } from '@idx/protocol/config-desktop';
import type { Log } from '../log';
import type { SavedBrowser } from './browser-manager';

const Dim = z.number().int().min(BROWSER.deviceMin).max(BROWSER.deviceMax);
const Device = z.object({
  id: z.string().min(1).max(BROWSER.deviceIdMaxChars), width: Dim, height: Dim, dpr: z.number().min(BROWSER.dprMin).max(BROWSER.dprMax),
  mobile: z.boolean(), touch: z.boolean(), rotated: z.boolean(),
});
const Throttle = z.enum(BROWSER_THROTTLE.map((t) => t.id) as [BrowserThrottleId, ...BrowserThrottleId[]]);
const SavedTab = z.object({
  id: z.string().min(1).max(IPC_LIMITS.idChars),
  url: z.string().max(IPC_LIMITS.urlChars),
  title: z.string().max(BROWSER.titleMaxChars).catch(''),
  zoom: z.number().min(BROWSER.zoomSteps[0]).max(BROWSER.zoomSteps[BROWSER.zoomSteps.length - 1]!).catch(1),
  device: Device.nullable().catch(null),
  throttle: Throttle.catch('none'),
  /** IDX-1360 (L3-4): a page, not the owner, navigated the tab to `url`. */
  byPage: z.boolean().optional().catch(undefined),
});
const SavedProject = z.object({
  tabs: z.array(SavedTab).max(100),
  activeId: z.string().nullable(),
  recent: z.array(z.string().max(IPC_LIMITS.urlChars)).max(BROWSER.recentMax).catch([]),
});
const SavedBrowserSchema = z.record(z.string(), SavedProject);

/** IDX-65: browser tabs, URLs, device mode and zoom per project. A missing or bad file restores nothing. */
export function readBrowserState(file: string, log: Log): SavedBrowser {
  let raw: string;
  try { raw = readFileSync(file, 'utf8'); } catch { return {}; }
  try {
    const parsed = SavedBrowserSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
    log('warn', `browser state ignored: ${parsed.error.issues.length} invalid field(s)`);
  } catch (err) { log('warn', `browser state unreadable: ${String(err)}`); }
  return {};
}

/** Atomic write (temp file + rename), so a crash mid-write never leaves half a file. */
export function writeBrowserState(file: string, state: SavedBrowser, log: Log): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(state));
    renameSync(tmp, file);
  } catch (err) { log('warn', `browser state not saved: ${String(err)}`); }
}
