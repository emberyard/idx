/**
 * IDX-41: where an app-menu command goes. The focused window, else the frontmost IDX window (brought forward), else a
 * new window, which gets the command once its page has loaded (the preload holds it until the app subscribes). Before
 * this, About / Settings / New Chat did nothing at all when no IDX window was focused.
 */
export interface MenuRouteDeps<C> {
  focused(): string | undefined;
  first(): string | undefined;
  focus(windowId: string): void;
  openNew(): string;
  whenLoaded(windowId: string, run: () => void): void;
  send(windowId: string, cmd: C): void;
}

export function routeMenuCommand<C>(cmd: C, d: MenuRouteDeps<C>): void {
  const focused = d.focused();
  if (focused !== undefined) { d.send(focused, cmd); return; }
  const other = d.first();
  if (other !== undefined) { d.focus(other); d.send(other, cmd); return; }
  const id = d.openNew();
  d.whenLoaded(id, () => d.send(id, cmd));
}
