import { NEW_CHAT_TERMINAL_LINK, START_OVER } from '#config';
import type { Project } from '../host/rpc';
import { NewChatHeading } from '../newchat/NewChatHeading';
import { useChatSessionId } from '../store/chatScope';
import { useActions, useIdx } from '../store/context';
import { SquareTerminal } from 'lucide-react';
import { DropdownMenu } from '../ui';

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
  return (
    <DropdownMenu label={NEW_CHAT_TERMINAL_LINK.menu} align="end" entries={[{
      kind: 'item', id: 'claude-terminal', icon: SquareTerminal,
      label: draftClaude ? NEW_CHAT_TERMINAL_LINK.copy.start : NEW_CHAT_TERMINAL_LINK.copy.open,
      onSelect: () => { if (draftClaude) void actions.startClaudeTerminal(); else if (blankClaude) void actions.openChatTerminal(blankClaude); },
    }]} trigger={(p) => <button type="button" {...p} aria-label={NEW_CHAT_TERMINAL_LINK.menu} title={NEW_CHAT_TERMINAL_LINK.menu} data-testid="empty-chat-menu" className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground state-fill hover:text-foreground"><SquareTerminal aria-hidden className="size-icon-sm" /></button>} />
  );
}

export function NewChatHero({ project }: { project: Project | undefined }) {
  const chatId = useChatSessionId();
  const existing = useIdx((s) => chatId !== null && s.sessions[chatId] !== undefined);
  // ticket 1178 E1: a draft says what to do and where; an existing blank chat keeps its own line.
  if (!existing) return <NewChatHeading project={project} as="h1" />;
  return (
    <div className="group mx-auto flex w-full max-w-chat flex-col items-center gap-1 px-gutter pb-5 pt-3 text-center">
      <h1 className="page-title max-w-full [overflow-wrap:anywhere]">{START_OVER.copy.emptyChatTitle}</h1>
    </div>
  );
}
