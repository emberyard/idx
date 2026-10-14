import type { MenuItemConstructorOptions } from 'electron';

const MAX_NAMES = 3;

export function windowLabel(index: number, projectNames: string[]): string {
  const base = `Window ${index + 1}`;
  if (projectNames.length === 0) return base;
  const shown = projectNames.slice(0, MAX_NAMES).join(', ');
  return `${base} — ${shown}${projectNames.length > MAX_NAMES ? '…' : ''}`;
}

export function buildProjectMenu(o: {
  currentWindowId: string;
  windows: Array<{ id: string; label: string; locked?: boolean }>;
  projectCountInCurrent: number;
  move(to: string | 'new'): void;
}): MenuItemConstructorOptions[] {
  const others = o.windows.filter((w) => w.id !== o.currentWindowId);
  const submenu: MenuItemConstructorOptions[] = [
    ...others.map((w): MenuItemConstructorOptions => ({ label: w.locked ? `${w.label} (locked)` : w.label, click: () => o.move(w.id) })),
    ...(others.length > 0 ? [{ type: 'separator' } as MenuItemConstructorOptions] : []),
    { label: 'New Window', enabled: o.projectCountInCurrent > 1, click: () => o.move('new') },
  ];
  return [{ label: 'Move to Window', submenu }];
}
