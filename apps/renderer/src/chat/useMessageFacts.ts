import type { Message } from '../host/rpc';
import { useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { messageFacts } from './messageFacts';

/** `messageFacts` of one chat, from the store: for a reader that never shows the agent's running words. */
export const useMessageFacts = (sessionId: string | null | undefined): readonly Message[] => useIdx((s) => messageFacts((sessionId ? s.messages[sessionId] : undefined) ?? EMPTY_MESSAGES));
