import { NEW_CHAT_TERMINAL_LINK, PRODUCT_NAME, START_OVER, nightlyStatusLine } from '#config';
import { nightlyFlavor } from '../lib/devMarker';
import type { Project } from '../host/rpc';
import { isQuickChat, isSandbox, projectLabel } from '../store/selectors';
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
      kind: 'item', id: 'claude-terminal',
      label: draftClaude ? NEW_CHAT_TERMINAL_LINK.copy.start : NEW_CHAT_TERMINAL_LINK.copy.open,
      onSelect: () => { if (draftClaude) void actions.startClaudeTerminal(); else if (blankClaude) void actions.openChatTerminal(blankClaude); },
    }]} trigger={(p) => <button type="button" {...p} aria-label={NEW_CHAT_TERMINAL_LINK.menu} title={NEW_CHAT_TERMINAL_LINK.menu} data-testid="empty-chat-menu" className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"><SquareTerminal aria-hidden className="size-icon-sm" /></button>} />
  );
}

export function NewChatHero({ project }: { project: Project | undefined }) {
  const quick = isQuickChat(project);
  const chatId = useChatSessionId();
  const existing = useIdx((s) => chatId !== null && s.sessions[chatId] !== undefined);
  const title = existing ? START_OVER.copy.emptyChatTitle : quick || !project ? 'Start a chat' : `Start a chat in ${projectLabel(project)}`;
  return (
    <div className="group mx-auto flex w-full max-w-chat flex-col items-center gap-1 px-gutter pb-5 pt-3 text-center">
      <div className="flex w-full items-center justify-center gap-1">
      <h1 className="max-w-full text-base font-medium tracking-tight text-foreground [overflow-wrap:anywhere]">{existing ? START_OVER.copy.emptyChatTitle : quick ? 'Start a chat. No project needed.' : !project ? 'Start a chat' : isSandbox(project) ? `Start a chat in ${projectLabel(project)}. ${PRODUCT_NAME} keeps this folder.` : `Start a chat in ${projectLabel(project)}`}</h1>
      {draftClaude || blankClaude ? (
        <DropdownMenu label={NEW_CHAT_TERMINAL_LINK.menu} align="end" entries={[{
          kind: 'item', id: 'claude-terminal',
          label: draftClaude ? NEW_CHAT_TERMINAL_LINK.copy.start : NEW_CHAT_TERMINAL_LINK.copy.open,
          onSelect: () => { if (draftClaude) void actions.startClaudeTerminal(); else if (blankClaude) void actions.openChatTerminal(blankClaude); },
        }]} trigger={(p) => <button type="button" {...p} aria-label={NEW_CHAT_TERMINAL_LINK.menu} data-testid="empty-chat-menu" className="inline-flex opacity-0 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100"><SquareTerminal aria-hidden className="size-icon-sm text-muted-foreground" /></button>} />
      ) : null}
      </div>
      {nightlyFlavor() ? <p data-testid="nightly-empty-line" className="text-sm text-muted-foreground">{nightlyStatusLine()}</p> : null}
    </div>
  );
}
