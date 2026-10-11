import { ChatView } from '../app/ChatView';
import { useIdx } from '../store/context';

/** Test-only: the chat column or Settings, as the shell switches them (the composer unmounts in Settings). */
export function AppShellForDraft() {
  const view = useIdx((s) => s.view);
  return view === 'settings' ? <p>Settings</p> : <ChatView />;
}
