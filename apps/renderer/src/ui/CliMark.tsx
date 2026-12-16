import { agentAccountName, CLI_MARK, DEFAULT_PROFILE_ID, MODELS, type AgentChoice } from '#config';
import { BRAND_COLOUR, brandIconForAgent } from '@idx/protocol/brand-icons';
import { BrandIcon } from './BrandIcon';
import type { Profile, Session } from '../host/rpc';
import { isUnresolvedModelId, modelLabel } from '../composer/models';
import { useIdx } from '../store/context';
import { isAntigravityAgent } from '../store/profiles';
import { usePrefs } from '../theme/prefs';
import { cn } from '../lib/cn';
import { useRef } from 'react';
import { useAnchoredTooltip } from './Tooltip';

type MarkSession = Pick<Session, 'kind' | 'profileId'> & { model?: string | undefined };

/** Chat kinds that draw a CLI mark. Codex and DeepSeek carry one, the same as the other adapters (ticket 1192). */
const MARKED: ReadonlySet<string> = new Set(['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'dsh']);

/** ticket 474: which CLI a chat runs on: its kind, except that a Gemini-family chat on an Antigravity account is Antigravity. A terminal-only `shell` chat has none. */
export function agentOfSession(session: Pick<Session, 'kind' | 'profileId'>, profiles: readonly Profile[]): AgentChoice | null {
  if (!MARKED.has(session.kind)) return null;
  if (session.kind === 'gemini' && isAntigravityAgent(profiles.find((p) => p.id === session.profileId))) return 'antigravity';
  return session.kind as AgentChoice;
}

/** The CLI the user's default account runs; their chats are the unmarked ones. */
export function defaultAgent(profiles: readonly Profile[], defaultProfileId: string | null): AgentChoice {
  const p = profiles.find((x) => x.id === (defaultProfileId ?? DEFAULT_PROFILE_ID));
  if (!p) return CLI_MARK.fallbackDefault;
  return isAntigravityAgent(p) ? 'antigravity' : p.provider;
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
  // A default account named just like its CLI ("Gemini" under Gemini CLI) is not said twice; "Cursor (your setup)" still is.
  const account = profile && agentAccountName(CLI_MARK.names[agent], profile.label).toLowerCase() !== CLI_MARK.names[agent].toLowerCase() ? profile.label : null;
  return CLI_MARK.copy.tooltip(CLI_MARK.products[agent], model, account);
}

/** Where a mark sits: its monochrome ink follows the surface. On an amber / red Needs you card the card's own colour wins over the vendor colours. */
export type CliMarkSurface = 'sidebar' | 'panel' | 'warning' | 'error';
const MONO: Record<CliMarkSurface, string> = {
  sidebar: 'text-sidebar-subtle-foreground',
  panel: 'text-muted-foreground',
  warning: 'text-attn-text',
  error: 'text-danger-text',
};
/** One 16 px mark. `md` is the header, which also says the name. */
const SIZE = { sm: 'text-xs', md: 'text-xs' } as const;
/** Ink marks have no vendor paint. Colour mode still gives each one a distinct token. */
const INK_TINT: Partial<Record<AgentChoice, string>> = {
  grok: 'text-cli-grok', cursor: 'text-cli-cursor', kimi: 'text-cli-kimi',
  codex: 'text-cli-codex', opencode: 'text-cli-opencode', dsh: 'text-cli-dsh',
};
export type CliMarkSize = keyof typeof SIZE;

/**
 * ticket 474 / ticket 712 / ticket 813: the ONE mark naming the CLI a chat runs on, used everywhere a chat is named (sidebar rows, Needs you, approvals
 * rail, Projects page, chat header and column headers, ⌘K, the chat browser). The company mark from the shared registry (the words still
 * carry the name; colour is never the only cue). Same place in every list, never shrinks (the title gives way). Ticket 837: drawn in the vendor's own colours by default;
 * Colour is the default (ticket 1190). Settings ▸ Appearance ▸ CLI marks ▸ Monochrome makes it follow the text colour. In a list it is left out for the default CLI unless `always`;
 * the chat header always shows it and follows the same colour preference as the sidebar. Tooltip and accessible name: "Runs on Claude · <model> · <account>".
 */
export function CliMark({ session, agent: given, className, always = false, size = 'sm', surface = 'sidebar', words = false, bare = false, monoUnlessChosen = false }: {
  session?: MarkSession | undefined;
  /** A mark for a CLI with no chat behind it (the Settings preview): named by the product only. */
  agent?: AgentChoice;
  className?: string;
  /** ticket 599: also mark the default CLI (a row or a header that names the CLI of every chat). */
  always?: boolean;
  size?: CliMarkSize;
  surface?: CliMarkSurface;
  /** ticket 793: the chat header says the agent's name ("Gemini", never "Gemini CLI"). Lists keep the two-letter mark. */
  words?: boolean;
  /** ticket 1178 (polish P3): just the 14 px brand glyph, no box (⌘K rows). */
  bare?: boolean;
  /** ticket 1746: the sidebar's chat rows are monochrome until the person chooses Colour in Settings (an unset choice there means colour everywhere else). */
  monoUnlessChosen?: boolean;
}) {
  const profiles = useIdx((s) => s.profiles);
  const models = useIdx((s) => s.models);
  const defaultId = usePrefs((s) => s.defaultProfileId);
  const colourOn = usePrefs((s) => (monoUnlessChosen ? s.cliMarkColour === true : s.cliMarkColour !== false));
  const agent = given ?? (session ? agentOfSession(session, profiles) : null);
  const hidden = !agent || (!always && agent === defaultAgent(profiles, defaultId));
  const label = hidden ? '' : session ? cliMarkLabel(agent, session, profiles, models) : CLI_MARK.copy.label(CLI_MARK.products[agent]);
  const ref = useRef<HTMLSpanElement>(null);
  // ticket 1191: the kit tooltip, not the browser title.
  const tip = useAnchoredTooltip(label, ref);
  if (hidden) return null;
  const coloured = colourOn && (surface === 'sidebar' || surface === 'panel');
  const brand = brandIconForAgent(agent);
  const painted = brand ? BRAND_COLOUR[brand] : undefined;
  const ink = coloured && painted?.kind !== 'flat' && painted?.kind !== 'art';
  const icon = brand
    ? <BrandIcon id={brand} size="icon" tone={coloured ? 'auto' : 'mono'} />
    : <span className="type-caption">{CLI_MARK.marks[agent]}</span>;
  return (
    <span data-cli-mark={agent} data-cli-tone={coloured ? 'colour' : 'mono'} role="img" aria-label={label} ref={ref} {...tip.handlers} aria-describedby={tip.describedBy}
      className={cn('inline-flex size-4 shrink-0 select-none items-center justify-center font-medium tracking-normal', words && 'w-auto gap-1', bare ? 'text-muted-foreground' : cn(SIZE[size], !coloured && MONO[surface], ink && INK_TINT[agent]), className)}>
      {words ? <>{icon}{CLI_MARK.products[agent].replace(/ CLI$/, '')}</> : icon}
      {tip.node}
    </span>
  );
}
