import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { useIsAntigravityChat } from '../antigravity/AntigravityChat';
import { useEmptyChat } from '../app/useEmptyChat';
import { useCalmScreen } from '../store/calmScreen';
import { useIdx } from '../store/context';
import { useChatTerminalTab } from './ChatTerminal';

/**
 * ticket 1877: true when this chat shows its summary card. Every place that gives its facts up to the card (header, strip above the box,
 * the thread's own blocks) asks this, so a chat without a card (empty, shown as a terminal, Antigravity, Calmer screen Off) keeps them.
 */
export function useCardShown(sessionId: string | null): boolean {
  const calm = useCalmScreen();
  const empty = useEmptyChat(sessionId);
  const projectId = useIdx((s) => (sessionId ? s.sessions[sessionId]?.projectId ?? null : null));
  const terminal = useChatTerminalTab(projectId, sessionId);
  const agy = useIsAntigravityChat(sessionId);
  return calm && sessionId !== null && !empty && !terminal && !agy;
}

/**
 * ticket 1872, 1899: what the card takes at the right of the chat (`--card-room`: the card and a gap on both sides) and how far the reading column moves over
 * for it (`--card-pad`, a right padding): nothing while the card fits in the free space beside a centred column, else only as much as it needs. New chat has no
 * card and stands in the middle; the first send slides the box over (useDockFlip). Both are read by ChatView and by a wide block (styles.css `--wide-w`).
 */
export function cardRoomVars(calm: boolean, columnWidth: number): Record<string, string> {
  if (!calm || columnWidth < CALM_SCREEN.card.besideFrom) return {};
  return {
    '--card-room': `${CALM_SCREEN.card.width + 2 * CALM_SCREEN.card.gap}px`,
    '--card-pad': 'max(0px, min(var(--card-room), 2 * var(--card-room) + var(--chat-measure) + 2 * var(--idx-size-gutter) - 100cqw))',
  };
}
