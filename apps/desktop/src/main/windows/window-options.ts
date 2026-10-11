import type { BrowserWindowConstructorOptions } from 'electron';
import { PRODUCT_NAME } from '@idx/protocol/config';
import { TRAFFIC_LIGHT_POSITION, WINDOW_MIN_SIZE } from '@idx/protocol/config-desktop';
import { encodeBridgeArgs } from '../../shared/bridge-args';
import type { Rect } from './bounds';

export function buildWindowOptions(o: {
  bounds: Rect;
  preloadPath: string;
  windowId: string;
  backgroundColor: string;
  /** IDX-52: the running identity's name ("IDX", or "IDX Dev" for dev builds). */
  title?: string;
}): BrowserWindowConstructorOptions {
  return {
    ...o.bounds,
    minWidth: WINDOW_MIN_SIZE.width,
    minHeight: WINDOW_MIN_SIZE.height,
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
      additionalArguments: encodeBridgeArgs({ windowId: o.windowId }),
    },
  };
}
