import { NEW_CHAT_TERMINAL_LINK, PRODUCT_NAME, START_OVER } from '#config';
import { Ellipsis } from 'lucide-react';
import type { Project } from '../host/rpc';
import { isQuickChat, isSandbox, projectLabel } from '../store/selectors';
import { useChatSessionId } from '../store/chatScope';
import { useActions, useIdx } from '../store/context';
import { DropdownMenu, IconButton } from '../ui';

/**
 * Title over the centred composer of an empty chat. A quick chat's folder name is generated, so it is never shown.
 * ticket 108: a sandbox project is named like any project, with one line saying what a sandbox is.
 */
export function NewChatHero({ project }: { project: Project | undefined }) {
  const quick = isQuickChat(project);
  const actions = useActions();
  // ticket 115: a blank Claude chat can run as the real CLI instead (same chat; Chat | Terminal in its header later).
  const chatId = useChatSessionId();
  const blankClaude = useIdx((s) => (chatId && s.sessions[chatId]?.kind === 'claude' ? chatId : null));
  // ticket 166: a draft with a Claude account can run as the real CLI too (a Gemini draft has no terminal chat).
  const existing = useIdx((s) => chatId !== null && s.sessions[chatId] !== undefined);
  const draftClaude = useIdx((s) => chatId === null && s.activeProjectId !== null && s.profiles.find((p) => p.id === s.draft.profileId)?.provider === 'claude');
  return (
    <div className="mx-auto flex w-full max-w-chat flex-col items-start gap-1 px-gutter pb-5 pt-3 text-left">
      {/* ticket 375: a chat that exists but has nothing in it is not a draft: say so instead of offering to "start" it.
          The terminal menu sits on the same line. A second row was a stray "…" under the one sentence. */}
      <div className="flex w-full items-center gap-1">
      <h1 className="max-w-full text-sm font-medium text-foreground [overflow-wrap:anywhere]">{existing ? START_OVER.copy.emptyChatTitle : quick || !project ? 'Start a chat' : `Start a chat in ${projectLabel(project)}`}</h1>
      {draftClaude || blankClaude ? (
        <DropdownMenu label={NEW_CHAT_TERMINAL_LINK.menu} align="end" entries={[{
          kind: 'item', id: 'claude-terminal',
          label: draftClaude ? NEW_CHAT_TERMINAL_LINK.copy.start : NEW_CHAT_TERMINAL_LINK.copy.open,
          onSelect: () => { if (draftClaude) void actions.startClaudeTerminal(); else if (blankClaude) void actions.openChatTerminal(blankClaude); },
        }]} trigger={(p) => <IconButton {...p} label={NEW_CHAT_TERMINAL_LINK.menu} size="sm" variant="ghost-muted" data-testid="empty-chat-menu"><Ellipsis /></IconButton>} />
      ) : null}
      </div>
      {existing ? null : quick ? <p className="text-sm text-muted-foreground">No project needed. Move it to a project any time.</p>
        : isSandbox(project) ? <p className="text-sm text-muted-foreground">A sandbox: {PRODUCT_NAME} keeps its folder. Move it to a project to put it somewhere of yours.</p> : null}
    </div>
  );
}
