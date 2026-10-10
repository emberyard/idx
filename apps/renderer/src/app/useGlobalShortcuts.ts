import { useShortcuts } from '../keys/shortcuts';
import { useActions, useIdxStore } from '../store/context';
import { stripOrder } from '../store/selectors';

export function useGlobalShortcuts() {
  const actions = useActions();
  const store = useIdxStore();
  useShortcuts({
    palette: () => actions.setPaletteOpen(true),
    'attention.next': () => actions.jumpToNextAttention(),
    'chat.new': () => void actions.newChat(),
    'session.new': () => void actions.newSession(),
    'session.close': () => actions.closeSession(),
    'settings.open': () => actions.openSettings(),
    'project.open': () => void actions.addFolder(),
    'panel.toggle': () => actions.togglePanel(),
    'sidebar.toggle': () => actions.toggleSidebar(),
    'project.switch': (i) => {
      const id = stripOrder(store.getState())[i ?? 0];
      if (id) void actions.openProject(id);
    },
  });
}
