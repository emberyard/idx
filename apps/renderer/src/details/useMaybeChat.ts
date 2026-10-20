import { useChatScope } from '../store/chatScope';
import { useIdxOr } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';

/**
 * The chat a leaf row belongs to: its column's chat, else the focused chat; null when it is rendered on its own (no store, as in a
 * unit test of one tool step), where there is nothing to open into.
 */
export function useMaybeChat(): string | null {
  const scope = useChatScope();
  const active = useIdxOr(selectActiveSessionId, null);
  return scope ? scope.sessionId : active;
}

