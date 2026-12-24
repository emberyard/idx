import { File, Paths } from 'expo-file-system';

/** Ticket 1899: what New chat was last started with, so the next one starts there. Kept in the app's documents (iOS does not clear them). */
export interface NewChatPrefs {
  /** null = a chat with no project. */
  projectId: string | null;
  kind: string | null;
  /** The model last started per agent ('' = the agent's default). */
  models: Record<string, string>;
  /** A picked mode is remembered for the project it was picked in only: it never follows you to another one. */
  mode: { projectId: string | null; id: string } | null;
}

const NONE: NewChatPrefs = { projectId: null, kind: null, models: {}, mode: null };
const file = (): File => new File(Paths.document, 'idx-new-chat.json');
let held: NewChatPrefs | null = null;

export function newChatPrefs(): NewChatPrefs {
  if (held) return held;
  try {
    const f = file();
    const saved = f.exists ? (JSON.parse(f.textSync()) as Partial<NewChatPrefs>) : {};
    held = { ...NONE, ...saved, models: { ...saved.models } };
  } catch {
    held = { ...NONE };
  }
  return held;
}

export function rememberNewChat(next: NewChatPrefs): void {
  held = next;
  try { void Promise.resolve(file().write(JSON.stringify(next))).catch(() => undefined); } catch { /* no disk: kept while the app runs */ }
}
