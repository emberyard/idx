import { PRODUCT_NAME } from '#config';
import type { Project } from '../host/rpc';
import { isQuickChat, isSandbox, projectLabel } from '../store/selectors';

/**
 * Title over the centred composer of an empty chat. A quick chat's folder name is generated, so it is never shown.
 * ticket 108: a sandbox project is named like any project, with one line saying what a sandbox is.
 */
export function NewChatHero({ project }: { project: Project | undefined }) {
  const quick = isQuickChat(project);
  return (
    <div className="mx-auto flex w-full max-w-chat flex-col items-center gap-1 px-gutter pb-5 text-center">
      <h1 className="text-xl font-semibold text-foreground">{quick || !project ? 'Start a chat' : `Start a chat in ${projectLabel(project)}`}</h1>
      {quick ? <p className="text-sm text-muted-foreground">A quick chat, no folder needed. Keep it as a project any time.</p>
        : isSandbox(project) ? <p className="text-sm text-muted-foreground">A sandbox: {PRODUCT_NAME} keeps its folder. Keep it as a project to move it somewhere of yours.</p> : null}
    </div>
  );
}
