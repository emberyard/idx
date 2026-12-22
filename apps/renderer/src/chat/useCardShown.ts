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

/** ticket 1872: the text column moves over for a card that stands beside it: below `noPadFrom`, and always with the Full chat width. */
export const cardTakesRoom = (columnWidth: number, drawn: string): boolean =>
  columnWidth >= CALM_SCREEN.card.besideFrom && (columnWidth < CALM_SCREEN.card.noPadFrom || drawn === 'full');
