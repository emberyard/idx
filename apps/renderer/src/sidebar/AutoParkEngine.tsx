import { useIdx } from '../store/context';
import { useAutoPark } from './autoPark';

/** ticket 705 O4: Labs ▸ Auto-park old chats, mounted once per main window at the app root (it must run while Settings is open too). */
export function AutoParkEngine() {
  const view = useIdx((s) => s.windowKind === 'view');
  return view ? null : <Engine />;
}
function Engine() { useAutoPark(); return null; }
