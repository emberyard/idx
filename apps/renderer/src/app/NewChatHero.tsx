import { NEW_CHAT_TERMINAL_LINK, PRODUCT_NAME, START_OVER } from '#config';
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
    <div className="mx-auto flex w-full max-w-chat flex-col items-start gap-1 px-gutter pb-2 text-left">
      {/* An existing chat already has its hint. A new one needs the one line, or the page is only a box. */}
      <h1 className={existing ? 'sr-only' : 'text-base font-medium tracking-tight text-foreground'}>{title}</h1>
      {existing ? <p className="text-sm text-muted-foreground">{START_OVER.copy.emptyChatHint}</p> : quick ? <p className="text-sm text-muted-foreground">No project needed. Move it to a project any time.</p>
        : isSandbox(project) ? <p className="text-sm text-muted-foreground">A sandbox: {PRODUCT_NAME} keeps its folder. Move it to a project to put it somewhere of yours.</p>
        : <p className="text-sm text-muted-foreground">The reply stays with this project.</p>}
    </div>
  );
}
