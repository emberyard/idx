import type { Project } from '../host/rpc';

/** Title over the centred composer of an empty chat. A sandbox's folder name is generated, so it is never shown. */
export function NewChatHero({ project }: { project: Project | undefined }) {
  const sandbox = project?.kind === 'sandbox';
  return (
    <div className="mx-auto flex w-full max-w-chat flex-col items-center gap-1 px-gutter pb-5 text-center">
      <h1 className="text-xl font-semibold text-foreground">{sandbox || !project ? 'Start a chat' : `Start a chat in ${project.name}`}</h1>
      {sandbox ? <p className="text-sm text-muted-foreground">A quick chat, no folder needed. Save it as a project any time.</p> : null}
    </div>
  );
}
