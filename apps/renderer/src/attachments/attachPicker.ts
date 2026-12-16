import { ATTACH_MOVE } from '@idx/protocol/config-move-attachment';
import { create } from 'zustand';
import type { Actions } from '../store/actions';
import type { IdxStore } from '../store/store';
import { focusedProjectId, placeOf, sessionLabel } from '../store/selectors';
import { toast } from '../ui';
import { addToDraft, type DraftAttachment } from './draftInsert';

/** One attachment as a menu or the picker names it: a stored path, its shown name and what it is. */
export interface AttachItem { path: string; name: string; kind: 'image' | 'file' | 'dir'; size?: number | undefined }

export interface AttachPickerRequest {
  items: readonly AttachItem[];
  /** A chip being moved: called once the files are in the other chat's box (or were already there), so this box lets go of them. */
  moving: boolean;
  onLanded: (() => void) | undefined;
}

/** The chat picker's state (ticket 1764). `openAttachPicker` is the one way in; the dialog (`AttachTargetDialog`) reads it. */
export const useAttachPicker = create<{ request: AttachPickerRequest | null }>(() => ({ request: null }));
export const openAttachPicker = (request: AttachPickerRequest): void => useAttachPicker.setState({ request });
export const closeAttachPicker = (): void => useAttachPicker.setState({ request: null });

export type AttachTarget = { kind: 'chat'; sessionId: string; projectId: string } | { kind: 'new'; key: string };

const asDraft = (a: AttachItem): DraftAttachment => ({ kind: a.kind, path: a.path, name: a.name, ...(a.size === undefined ? {} : { size: a.size }) });

/** The draft key of the New chat start screen the window would open: the project of a project window, else none. */
export const newChatKey = (store: IdxStore): string => focusedProjectId(store.getState()) ?? '';

/**
 * Puts the items in the target chat's message box and says so (never sends). The toast offers "Go there": the chat, or the New chat start
 * screen. For a move, `onLanded` runs when the files are there (or were already there), so the chip leaves this box.
 */
export function landAttachments(store: IdxStore, actions: Pick<Actions, 'openChat' | 'newChat'>, req: AttachPickerRequest, target: AttachTarget): void {
  const key = target.kind === 'chat' ? target.sessionId : target.key;
  const s = store.getState();
  const chat = target.kind === 'chat' ? s.sessions[target.sessionId] : undefined;
  const label = chat ? sessionLabel(chat) : ATTACH_MOVE.copy.newChat;
  const result = addToDraft(key, req.items.map(asDraft));
  const first = req.items[0]?.name ?? '';
  const C = ATTACH_MOVE.copy;
  if (result.added === 0 && result.skipped === 'full') { toast({ title: C.full(label), tone: 'warning' }); return; }
  const go = { label: C.goThere, onClick: () => { void (target.kind === 'chat' ? actions.openChat(target.projectId, target.sessionId) : actions.newChat()); } };
  if (result.added === 0) toast({ title: C.already(first, label), tone: 'neutral', action: go });
  else toast({ title: target.kind === 'chat' ? C.added(req.items.length === 1 ? first : `${req.items.length} files`, label) : C.addedNew(req.items.length === 1 ? first : `${req.items.length} files`), description: req.moving ? `${C.addedDescription} ${C.movedFrom}` : C.addedDescription, tone: 'success', action: go });
  req.onLanded?.();
}

/** What a row of the picker is called: the chat and where it lives. */
export const targetPlace = (store: IdxStore, projectId: string): string => placeOf(store.getState().projects[projectId]);
