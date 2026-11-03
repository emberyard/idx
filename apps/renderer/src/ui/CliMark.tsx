import { CLI_MARK, DEFAULT_PROFILE_ID, MODELS, type AgentChoice } from '#config';
import { BrandIcon } from './BrandIcon';
import type { Profile, Session } from '../host/rpc';
import { isUnresolvedModelId, modelLabel } from '../composer/models';
import { useIdx } from '../store/context';
import { isAntigravity } from '../store/profiles';
import { usePrefs } from '../theme/prefs';
import { cn } from '../lib/cn';

type MarkSession = Pick<Session, 'kind' | 'profileId'> & { model?: string | undefined };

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
 * ticket 712: the words behind a mark: "Runs on Claude · Opus 4.6 · Personal". The model is the chat's own (else its account's), named
 * from the cached list; an id the list cannot name yet and an unknown model are left out (never a raw id, never a guess), and so is an
 * account that no longer exists.
 */
export function cliMarkLabel(agent: AgentChoice, session: MarkSession, profiles: readonly Profile[], models: Parameters<typeof modelLabel>[1]): string {
  const profile = profiles.find((p) => p.id === session.profileId);
  const effective = session.model ?? profile?.model ?? null;
  const named = effective ? modelLabel(effective, models) : null;
  const model = !effective || isUnresolvedModelId(effective, models) || named === MODELS.unknownLabel ? null : named;
  return CLI_MARK.copy.tooltip(CLI_MARK.products[agent], model, profile?.label ?? null);
}

/** Where a mark sits: its monochrome ink follows the surface. On an amber / red Needs you card the card's own colour wins over the optional CLI colour. */
export type CliMarkSurface = 'sidebar' | 'panel' | 'warning' | 'error';
const MONO: Record<CliMarkSurface, string> = {
  sidebar: 'border-sidebar-border text-sidebar-subtle-foreground',
  panel: 'border-border text-subtle-foreground',
  warning: 'border-warning-border text-warning-foreground',
  error: 'border-error text-error-foreground',
};
/** ticket 712: the optional colours (`cli-*` tokens: no amber, red or purple). Static class names so Tailwind sees them. */
const COLOUR: Record<AgentChoice, string> = {
  claude: 'border-cli-claude/50 text-cli-claude',
  gemini: 'border-cli-gemini/50 text-cli-gemini',
  antigravity: 'border-cli-antigravity/50 text-cli-antigravity',
  grok: 'border-cli-grok/50 text-cli-grok',
  cursor: 'border-cli-cursor/50 text-cli-cursor',
};
/** `sm` = lists (18 px box, the row's small text); `md` = the chat header (20 px box). */
const SIZE = { sm: 'h-badge px-1 text-2xs', md: 'h-kbd px-1.5 text-xs' } as const;
export type CliMarkSize = keyof typeof SIZE;

/**
 * ticket 474 / ticket 712 / ticket 813: the ONE mark naming the CLI a chat runs on, used everywhere a chat is named (sidebar rows, Needs you, approvals
 * rail, Projects page, chat header and column headers, ⌘K, the chat browser). The company mark from the shared registry (the words still
 * carry the name; colour is never the only cue). Same place in every list, never shrinks (the title gives way). Monochrome by default;
 * Settings ▸ Appearance ▸ CLI marks ▸ Colour tints the mark. In a list it is left out for the default CLI unless `always`;
 * the chat header always shows it. Tooltip and accessible name: "Runs on Claude · <model> · <account>".
 */
export function CliMark({ session, agent: given, className, always = false, size = 'sm', surface = 'sidebar', words = false }: {
  session?: MarkSession | undefined;
  /** A mark for a CLI with no chat behind it (the Settings preview): named by the product only. */
  agent?: AgentChoice;
  className?: string;
  /** ticket 599: also mark the default CLI (a row or a header that names the CLI of every chat). */
  always?: boolean;
  size?: CliMarkSize;
  surface?: CliMarkSurface;
  /** ticket 793: the chat header says the CLI's name. Lists keep the two-letter mark. */
  words?: boolean;
}) {
  const profiles = useIdx((s) => s.profiles);
  const models = useIdx((s) => s.models);
  const defaultId = usePrefs((s) => s.defaultProfileId);
  const colourOn = usePrefs((s) => s.cliMarkColour === true);
  const agent = given ?? (session ? agentOfSession(session, profiles) : null);
  if (!agent || (!always && agent === defaultAgent(profiles, defaultId))) return null;
  const label = session ? cliMarkLabel(agent, session, profiles, models) : CLI_MARK.copy.label(CLI_MARK.products[agent]);
  const coloured = colourOn && (surface === 'sidebar' || surface === 'panel');
  return (
    <span data-cli-mark={agent} data-cli-tone={coloured ? 'colour' : 'mono'} role="img" aria-label={label} title={label}
      className={cn('inline-flex shrink-0 select-none items-center gap-1 rounded-sm border font-medium leading-none tracking-normal', SIZE[size], coloured ? COLOUR[agent] : MONO[surface], className)}>
      {words ? <><BrandIcon id={agent} size={size === 'md' ? 'icon' : 'icon-sm'} />{CLI_MARK.products[agent]}</> : <BrandIcon id={agent} size={size === 'md' ? 'icon' : 'icon-sm'} />}
    </span>
  );
}
