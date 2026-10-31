import { create } from 'zustand';

/**
 * ticket 705 O2: what is typed in the New chat box (a draft with no chat yet), for the suggestions under it. Only the focused
 * composer of a draft writes it; a chat's composer never does. `key` is the draft's key ('' = New chat with no project, else the project id).
 */
export interface NewChatText { key: string | null; text: string; attachments: number }
export const useNewChatText = create<NewChatText>(() => ({ key: null, text: '', attachments: 0 }));

/** Empties the New chat box with this key (the Composer listens), so text sent to another chat is not left behind in the draft. */
export const COMPOSER_CLEAR_EVENT = 'idx:composer-clear';
