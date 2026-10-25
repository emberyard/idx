import { NEW_CHAT_TERMINAL_LINK, PRODUCT_NAME, START_OVER } from '#config';
import type { Project } from '../host/rpc';
import { isQuickChat, isSandbox, projectLabel } from '../store/selectors';
import { useChatSessionId } from '../store/chatScope';
import { useActions, useIdx } from '../store/context';

/** A text link, like the other in-text actions: underlined, token colour, focus ring (ticket 427). */
const LINK_CLASS = 'mt-1 inline-flex h-control-sm items-center rounded-sm px-1 text-sm text-foreground underline decoration-muted-foreground/50 underline-offset-2 transition-quick hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70';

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
    <div className="mx-auto flex w-full max-w-chat flex-col items-center gap-1 px-gutter pb-5 text-center">
      {/* ticket 375: a chat that exists but has nothing in it is not a draft: say so instead of offering to "start" it. */}
      <h1 className="max-w-full text-xl font-semibold text-foreground [overflow-wrap:anywhere]">{existing ? START_OVER.copy.emptyChatTitle : quick || !project ? 'Start a chat' : `Start a chat in ${projectLabel(project)}`}</h1>
      {existing ? <p className="text-sm text-muted-foreground">{START_OVER.copy.emptyChatHint}</p> : quick ? <p className="text-sm text-muted-foreground">No project needed. Move it to a project any time.</p>
        : isSandbox(project) ? <p className="text-sm text-muted-foreground">A sandbox: {PRODUCT_NAME} keeps its folder. Move it to a project to put it somewhere of yours.</p> : null}
      {draftClaude ? (
        <button type="button" className={LINK_CLASS} onClick={() => void actions.startClaudeTerminal()}>{NEW_CHAT_TERMINAL_LINK.copy.start}</button>
      ) : blankClaude ? (
        <button type="button" className={LINK_CLASS} onClick={() => void actions.openChatTerminal(blankClaude)}>{NEW_CHAT_TERMINAL_LINK.copy.open}</button>
      ) : null}
    </div>
  );
}
