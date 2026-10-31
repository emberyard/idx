import { CLI_MARK, DEFAULT_PROFILE_ID, type AgentChoice } from '#config';
import type { Profile, Session } from '../host/rpc';
import { useIdx } from '../store/context';
import { isAntigravity } from '../store/profiles';
import { usePrefs } from '../theme/prefs';
import { cn } from '../lib/cn';

/** ticket 474: which of the five CLIs a chat runs on: its kind, except that a Gemini-family chat on an Antigravity account is Antigravity. A terminal-only `shell` chat has none. */
export function agentOfSession(session: Pick<Session, 'kind' | 'profileId'>, profiles: readonly Profile[]): AgentChoice | null {
  if (session.kind !== 'claude' && session.kind !== 'gemini' && session.kind !== 'grok' && session.kind !== 'cursor') return null;
  return session.kind === 'gemini' && isAntigravity(profiles.find((p) => p.id === session.profileId)) ? 'antigravity' : session.kind;
}

/** The CLI the user's default account runs; their chats are the unmarked ones. */
export function defaultAgent(profiles: readonly Profile[], defaultProfileId: string | null): AgentChoice {
  const p = profiles.find((x) => x.id === (defaultProfileId ?? DEFAULT_PROFILE_ID));
  if (!p) return CLI_MARK.fallbackDefault;
  return isAntigravity(p) ? 'antigravity' : p.provider;
}

/**
 * ticket 474: a small calm mark naming the CLI a chat runs on. Monochrome two letters in a hairline box (colour comes from the surface via
 * `className`), same size and place in every list, never shrinks (the title gives way). Renders nothing for the default CLI, so a list of the
 * default CLI is unchanged. The tooltip and accessible name say the CLI in words.
 */
export function CliMark({ session, className, always = false }: { session: Pick<Session, 'kind' | 'profileId'> | undefined; className?: string; /** ticket 599: also mark the default CLI (a row that names the CLI of every chat). */ always?: boolean }) {
  const profiles = useIdx((s) => s.profiles);
  const defaultId = usePrefs((s) => s.defaultProfileId);
  if (!session) return null;
  const agent = agentOfSession(session, profiles);
  if (!agent || (!always && agent === defaultAgent(profiles, defaultId))) return null;
  return <AgentMark agent={agent} {...(className ? { className } : {})} />;
}

/** ticket 716: the same mark for a CLI by name (a chat that is not a chat of this app yet, e.g. one started elsewhere). */
export function AgentMark({ agent, className }: { agent: AgentChoice; className?: string }) {
  const label = CLI_MARK.copy.label(CLI_MARK.names[agent]);
  return (
    <span data-cli-mark={agent} role="img" aria-label={label} title={label}
      className={cn('inline-flex h-badge shrink-0 select-none items-center rounded-sm border px-1 text-2xs font-medium leading-none', className)}>
      {CLI_MARK.marks[agent]}
    </span>
  );
}
