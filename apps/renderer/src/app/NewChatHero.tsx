import { NEW_CHAT_TERMINAL_LINK, START_OVER } from '#config';
import type { Project } from '../host/rpc';
import { readLayoutDirection, LAYOUT_EXPERIMENT_KEY } from '../lib/layoutExperiment';
import { NewChatHeading } from '../newchat/NewChatHeading';
import { useChatSessionId } from '../store/chatScope';
import { useActions, useIdx } from '../store/context';
import { SquareTerminal } from 'lucide-react';
import { IconButton } from '../ui';

/**
 * Title over the centred composer of an empty chat. A quick chat's folder name is generated, so it is never shown.
 * ticket 108: a sandbox project is named like any project, with one line saying what a sandbox is.
 */
/** The empty-chat CLI action. It lives on the composer toolbar, beside Model and Mode, so the field stays the screen. */
export function EmptyCliAction() {
  const actions = useActions();
  const chatId = useChatSessionId();
  const blankClaude = useIdx((s) => (chatId && s.sessions[chatId]?.kind === 'claude' ? chatId : null));
  const draftClaude = useIdx((s) => chatId === null && s.activeProjectId !== null && s.profiles.find((p) => p.id === s.draft.profileId)?.provider === 'claude');
  if (!draftClaude && !blankClaude) return null;
  // R2-12: one action is a button with a tooltip, not a one-item menu.
  const start = draftClaude;
  return (
    <IconButton label={start ? NEW_CHAT_TERMINAL_LINK.copy.start : NEW_CHAT_TERMINAL_LINK.copy.open} tooltip size="sm" data-testid="empty-chat-menu"
      onClick={() => { if (start) void actions.startClaudeTerminal(); else if (blankClaude) void actions.openChatTerminal(blankClaude); }}>
      <SquareTerminal aria-hidden />
    </IconButton>
  );
}

export function NewChatHero({ project }: { project: Project | undefined }) {
  const chatId = useChatSessionId();
  const existing = useIdx((s) => chatId !== null && s.sessions[chatId] !== undefined);
  // ticket 1178 E1: a draft says what to do and where; an existing blank chat keeps its own line.
  if (!existing) return <NewChatHeading project={project} as="h1" />;
  const experiment = readLayoutDirection(location.search, localStorage.getItem(LAYOUT_EXPERIMENT_KEY));
  if (experiment !== 'off') {
    const where = project?.name ? ` in ${project.name}` : '';
    return (
      <div data-exp-empty className="mx-auto flex w-full max-w-chat flex-col items-center gap-2 px-gutter pb-2 pt-3 text-center">
        <h1 className="page-title max-w-full [overflow-wrap:anywhere]">{`What should we do${where}?`}</h1>
        <p className="text-sm text-muted-foreground">The message box is here with you. Recent work stays in the sidebar.</p>
      </div>
    );
  }
  return (
    <div className="group mx-auto flex w-full max-w-chat flex-col items-center gap-1 px-gutter pb-5 pt-3 text-center">
      <h1 className="page-title max-w-full [overflow-wrap:anywhere]">{START_OVER.copy.emptyChatTitle}</h1>
    </div>
  );
}
