import { FINISH_NOTICE, OPEN_CHAT_ASK } from '@idx/protocol/config';

/** What `before-input-event` reports, the parts read here. */
export interface KeyInput { type: string; key: string; meta: boolean; control: boolean }

const BARE = new Set(['Meta', 'Control', 'Alt', 'Shift', 'CapsLock', 'Escape']);
/** With ⌘ or ⌃ these still edit text: paste, cut, undo, delete, moving the caret. Any other chord is a command, not typing. */
const EDITS = new Set(['v', 'x', 'z', 'y', 'backspace', 'delete', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'enter']);

/** ticket 1879: when the person last pressed a typing key in any of the app's windows (Browser pages included). */
export class TypingWatch {
  private at = Number.NEGATIVE_INFINITY;
  constructor(private readonly now: () => number = Date.now) {}
  note(input: KeyInput): void {
    if (input.type !== 'keyDown' || BARE.has(input.key) || /^F\d+$/.test(input.key)) return;
    if ((input.meta || input.control) && !EDITS.has(input.key.toLowerCase())) return;
    this.at = this.now();
  }
  typedWithin(ms: number): boolean { return this.now() - this.at <= ms; }
}

export interface OpenChatAsk { projectId: string; sessionId?: string | undefined }
export interface OpenChatDeps {
  /** A window of this app is the key window. */
  inFront(): boolean;
  typedWithin(ms: number): boolean;
  /** Open as a notification click would. */
  open(ask: OpenChatAsk): void;
  notify(copy: { title: string; body: string }, onClick: () => void, opts: { id: string; open: string }): void;
  /** The chat's (or project's) name, if known. */
  name(ask: OpenChatAsk): Promise<string | undefined>;
}

/** ticket 1879: switch to it, or leave the person alone and put one notice up whose click opens it. */
export async function openChatOrNotify(ask: OpenChatAsk, d: OpenChatDeps): Promise<'opened' | 'noticed'> {
  if (d.inFront() && !d.typedWithin(OPEN_CHAT_ASK.recentTypingMs)) { d.open(ask); return 'opened'; }
  const C = OPEN_CHAT_ASK.copy;
  const name = await d.name(ask).catch(() => undefined);
  d.notify(
    { title: ask.sessionId ? C.title(name ?? C.chatFallback) : C.projectTitle(name ?? C.projectFallback), body: C.body },
    () => d.open(ask),
    { id: FINISH_NOTICE.noticeId(ask.sessionId ?? ask.projectId), open: C.open },
  );
  return 'noticed';
}
