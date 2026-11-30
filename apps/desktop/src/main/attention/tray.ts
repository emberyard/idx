/**
 * The macOS menu-bar item. Other platforms get a no-op: the inbox in the window is the list there.
 * The menu itself is built in menu-bar.ts, which has no Electron.
 */
import { Menu, Tray, nativeImage, type MenuItemConstructorOptions } from 'electron';
import { ATTENTION_INBOX } from '@idx/protocol/config-attention-inbox';
import { menuBarModel, menuBarOff, type MenuBarAction, type MenuBarEntry, type MenuChat } from './menu-bar';

export interface MenuBarHandle { refresh(): Promise<void>; stop(): void }

export interface MenuBarDeps {
  working(): Promise<number>;
  needs(): Promise<number>;
  chats(): Promise<MenuChat[]>;
  projectName(id: string): string | undefined;
  act(action: MenuBarAction): void;
}

/** A 16×16 template image: black pixels and alpha, so macOS tints it. */
function glyph(): Electron.NativeImage {
  const buf = Buffer.alloc(16 * 16 * 4);
  for (let y = 3; y < 13; y++) {
    for (let x = 6; x < 10; x++) {
      const i = (y * 16 + x) * 4;
      buf[i + 3] = 255;
    }
  }
  const image = nativeImage.createFromBitmap(buf, { width: 16, height: 16 });
  image.setTemplateImage(true);
  return image;
}

function template(items: readonly MenuBarEntry[], act: (a: MenuBarAction) => void): MenuItemConstructorOptions[] {
  return items.map((item): MenuItemConstructorOptions => {
    if (item.kind === 'sep') return { type: 'separator' };
    return {
      label: item.label,
      enabled: item.enabled,
      ...(item.submenu ? { submenu: template(item.submenu, act) } : {}),
      ...(item.action && !item.submenu ? { click: () => act(item.action!) } : {}),
    };
  });
}

/** Darwin only. Refresh on a timer, and whenever the caller asks (attention changed, or the menu is about to open). */
export function startMenuBar(d: MenuBarDeps): MenuBarHandle {
  if (process.platform !== 'darwin' || menuBarOff(process.env)) return { async refresh() {}, stop() {} };
  const tray = new Tray(glyph());
  let busy = false;
  let again = false;
  const refresh = async (): Promise<void> => {
    if (busy) { again = true; return; }
    busy = true;
    try {
      do {
        again = false;
        const [working, needs, chats] = await Promise.all([
          d.working().catch(() => 0),
          d.needs().catch(() => 0),
          d.chats().catch(() => [] as MenuChat[]),
        ]);
        const model = menuBarModel({ working, needs, chats, projectName: d.projectName });
        tray.setTitle(model.barText ? ` ${model.barText}` : '');
        tray.setToolTip(model.title);
        tray.setContextMenu(Menu.buildFromTemplate(template(model.items, d.act)));
      } while (again);
    } finally { busy = false; }
  };
  tray.on('mouse-enter', () => { void refresh(); });
  tray.on('click', () => { void refresh(); });
  const timer = setInterval(() => { void refresh(); }, ATTENTION_INBOX.menuRefreshMs);
  timer.unref?.();
  return { refresh, stop() { clearInterval(timer); tray.destroy(); } };
}
