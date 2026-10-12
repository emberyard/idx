import type { BrowserWindowConstructorOptions } from 'electron';
import { PRODUCT_NAME } from '@idx/protocol/config';
import { TRAFFIC_LIGHT_POSITION, VIEW_WINDOW, WINDOW_MIN_SIZE } from '@idx/protocol/config-desktop';
import { encodeBridgeArgs } from '../../shared/bridge-args';
import type { Rect } from './bounds';

export function buildWindowOptions(o: {
  bounds: Rect;
  preloadPath: string;
  windowId: string;
  backgroundColor: string;
  /** IDX-52: the running identity's name ("IDX", or "IDX Dev" for dev builds). */
  title?: string;
  /** IDX-7: a view window has slim chrome and a smaller minimum. */
  kind?: 'project' | 'view';
}): BrowserWindowConstructorOptions {
  const min = o.kind === 'view' ? VIEW_WINDOW.minSize : WINDOW_MIN_SIZE;
  return {
    ...o.bounds,
    minWidth: min.width,
    minHeight: min.height,
    show: false,
    title: o.title ?? PRODUCT_NAME,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: TRAFFIC_LIGHT_POSITION.x, y: TRAFFIC_LIGHT_POSITION.y },
    backgroundColor: o.backgroundColor,
    webPreferences: {
      preload: o.preloadPath,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: true,
      // Host port/token are NOT passed here (argv is visible to other processes); the preload
      // fetches them over IPC (IPC.bootstrap).
      additionalArguments: encodeBridgeArgs({ windowId: o.windowId, ...(o.kind === 'view' ? { kind: 'view' as const } : {}) }),
    },
  };
}
