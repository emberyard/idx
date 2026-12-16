import type { ReactNode } from 'react';
import { SquareTerminal, X } from 'lucide-react';
import { type AgentChoice, CLI_MARK, SIDEBAR_COLUMN } from '#config';
import { ATTENTION_VISUAL } from '../ui/attentionVisual';
import type { WaitReason } from './nextUp';
import type { Session } from '../host/rpc';
import { useIdx } from '../store/context';
import { agentOfSession, CliMark } from '../ui/CliMark';
import { STATUS_RULE } from '@idx/tokens';
import { cn } from '../lib/cn';
import { StatusGlyph, TextLink, Tooltip, Truncate, type GlyphKind } from '../ui';
import { formatAge, plainWhen } from '../lib/format';
import { modeIcon } from '../composer/modeIcons';
import { CHAT_PILL, permissionModeInfo, SIDEBAR_FIND } from '#config';
import type { ModeBadgeInfo } from './rowDetail';

/**
 * ticket 382 sidebar visual language: one channel per meaning (Confluence "Sidebar nav" > "Sidebar visual language"; docs/DEVELOPING.md).
 * These are the shared marks every sidebar row uses, so the same meaning always looks the same.
 */

/**
 * Recency: always the time since the LAST ACTIVITY (never created), in one short form, with the full date on hover. The one exception
 * is Needs you, whose rows count from when the request came in (`what` says so on hover).
 */
export function Age({ at, now, what = 'Last activity' }: { at: number; now: number; what?: string | undefined }) {
  const when = new Date(at);
  const full = `${what}: ${plainWhen(at, now)}`;
  return (
    <Tooltip label={full}>
      <time data-age dateTime={when.toISOString()} aria-label={full} className="type-caption text-muted-foreground tabular-nums">
        {formatAge(now - at)}
      </time>
    </Tooltip>
  );
}

/**
 * ticket 1496 (H1): the same age, drawn at rest at a row's right edge (it leaves while the row is hovered, where `Age` and the actions take its
 * place). Plain text, no tooltip of its own: the row's hover text carries the exact time. Settings ▸ Chat list ▸ Time on chat rows.
 */
export function RestAge({ at, now }: { at: number; now: number }) {
  return (
    <span data-row-age-rest data-reveal-out className="inline-flex shrink-0 pl-2">
      <time dateTime={new Date(at).toISOString()} aria-hidden className="type-caption text-sidebar-subtle-foreground tabular-nums">{formatAge(Math.max(0, now - at))}</time>
    </span>
  );
}

/** ticket 1496 (H1): what a chat row's hover text says after the title: when it was last active, then where it stands (empty parts left out). */
export function rowWhenLine(at: number, now: number, stands: string): string {
  return [SIDEBAR_FIND.lastActivity(plainWhen(at, now)), stands].filter(Boolean).join(' · ');
}

/**
 * Mode: one small badge on a chat row and a project row (rowDetail.modeBadge). ticket 1171: the same icon, word and bars as the composer
 * chip. The glyph is sidebar ink for every mode, including Bypass. A chat row mounts it only when Settings shows the mode badge and the chat is not in the project's mode.
 * Amber is never a mode.
 */
export function ModeBadge({ info }: { info: ModeBadgeInfo; /** Kept so older call sites compile; the word is the hover text, never a pill. */ compact?: boolean }) {
  const Icon = modeIcon(permissionModeInfo(info.mode).icon);
  // One status-size glyph. The word is the tooltip. No tinted pill, no signal bars, no red shield.
  return (
    <Tooltip bare label={info.label}>
      <span data-mode-badge="mode" data-mode={info.mode} role="img" aria-label={info.hint} aria-description={info.label} className="inline-flex shrink-0 text-sidebar-muted-foreground">
        <Icon aria-hidden className="size-icon-status" />
      </span>
    </Tooltip>
  );
}

/** Section header: the one style for the sidebar's groups (design v5: small caps, tertiary ink; the count shows only where the group has to say how many are hidden in it). */
export function SectionLabel({ label, count }: { label: string; count?: ReactNode }) {
  return (
    <>
      <span className="sidebar-head shrink-0 whitespace-nowrap">{label}</span>
      {count !== undefined && count !== null ? <span data-section-count className="min-w-0 truncate whitespace-nowrap type-caption tabular-nums">{' '}{count}</span> : null}
    </>
  );
}

/** ticket 1746 (labelled shelves): the heading of a folding shelf of the sidebar (Projects, Chats without a project): an icon, the name in the sidebar ink and the count as a caption. */
export function ShelfLabel({ icon, label, count }: { icon: ReactNode; label: string; count?: ReactNode }) {
  return (
    <>
      <span aria-hidden data-shelf-icon className="inline-flex size-icon shrink-0 items-center justify-center text-sidebar-muted-foreground [&_svg]:size-icon">{icon}</span>
      <Truncate text={label} data-shelf-label="" className="group-label min-w-0 whitespace-nowrap text-sidebar-foreground" />
      {count !== undefined && count !== null ? <span data-section-count className="shrink-0 whitespace-nowrap type-caption tabular-nums text-sidebar-subtle-foreground">{count}</span> : null}
    </>
  );
}

/**
 * Design v5: the label row of a sidebar list (Pinned, Projects, Recents): 12 px, medium, sentence case, muted, never a link (each page has its own row at the top);
 * `actions` sit at the right end (a +, a quiet menu). 20 px of air above, 6 below (a 16 px line; the + is 20 and reaches past it).
 */
export function SectionHead({ label, actions, testId, sticky = false }: { label: string; actions?: ReactNode; testId?: string; /** ticket 1580: stays at the top of the scrolling sidebar while its rows pass under it. */ sticky?: boolean }) {
  return (
    <div data-section-head={testId ?? label} className={cn('relative mt-5 mb-1.5 flex h-4 items-center gap-1.5 pl-2 pr-0', sticky && 'sticky top-0 layer-sticky h-6 bg-sidebar')}>
      <span data-testid={testId} className="sidebar-head min-w-0 truncate text-sidebar-header-foreground">{label}</span>
      {actions ? <span className="ml-auto flex shrink-0 items-center gap-0.5">{actions}</span> : null}
    </div>
  );
}

/** The header row geometry shared by every section (folds pass the same classes to Fold's header). */
export const SECTION_HEAD = 'h-control-sm min-h-0 overflow-hidden pl-1.5 text-sidebar-header-foreground hover:text-sidebar-foreground';

/**
 * ticket 1159: the state mark of a chat row, drawn the same in the sidebar, Home and the chat lists. A shaped icon (the 12-point status box)
 * for a chat that needs you, works, failed or finished; an idle chat gets NO mark (no hollow circle): its place stays empty so titles line up.
 */
/** ticket 1183: the glyph a chat LIST row wears (sidebar, Needs you group, palette): High risk and a new reply keep the card and the pill, the row is amber or green. */
export const listGlyph = (kind: GlyphKind): GlyphKind => (kind === 'unread' ? 'done' : NEEDS_YOU_KINDS.has(kind) ? 'approval' : kind);
/** ticket 1183 (R2A2): every kind of "this waits on you" (a request of any risk, a question, a plan, a stuck or failing check) is ONE sign, the filled amber triangle; the reason is the word and the card. */
const NEEDS_YOU_KINDS: ReadonlySet<GlyphKind> = new Set<GlyphKind>(['approval', 'approval-safe', 'approval-serious', 'input', 'plan', 'answer']);

export function ChatMark({ kind, label, title, quiet, hollow = false, className }: { kind: GlyphKind; label: string; title?: string | undefined; quiet?: boolean | undefined; hollow?: boolean | undefined; className?: string | undefined }) {
  if (hollow) return <StatusGlyph kind="idle" hollow label={label} {...(title ? { title } : {})} />;
  if (kind === 'idle') return <span aria-hidden data-mark-slot className={cn('inline-block size-icon shrink-0', className)} />;
  // Idle and working rows wear one 16 px stroke in the sidebar ink. Amber and red stay on Needs-you and failed.
  if (kind === 'working' || kind === 'running') {
    return <StatusGlyph kind={kind} label={label} box="icon" {...(title ? { title } : {})} {...(quiet ? { quiet } : {})} />;
  }
  // ticket 1183: colour keeps one meaning (COLOUR-TYPE-SPEC 3.1). A row that waits on you is always the amber triangle (a high-risk request is told by its card, not by a red
  // octagon that reads as Failed), and a finished chat with a new reply wears the green Done check (the old white dot meant nothing).
  const shown = listGlyph(kind);
  return <StatusGlyph kind={shown} label={label} {...(title ? { title } : {})} {...(quiet ? { quiet } : {})} />;
}

/**
 * Design v5: the ONE state mark at the right of a chat row, and nothing else at rest. Running = a 12 px ring turning in the accent; needs you = a 7 px amber
 * dot with a soft halo; failed = a red dot. Every other state (idle, done, a new reply, stopped) draws nothing. The label is the plain state word (hover text and screen readers).
 */
export type RowMarkKind = 'running' | 'needs' | 'failed';
export function rowMarkKind(kind: GlyphKind): RowMarkKind | null {
  if (kind === 'working' || kind === 'running') return 'running';
  if (kind === 'error') return 'failed';
  if (kind === 'idle' || kind === 'done' || kind === 'unread') return null;
  return 'needs';
}
/** Design v5: a folded project's one mark, from what is inside it: needs you beats failed beats working; nothing otherwise. */
export function projectMarkKind({ waiting, failed, working }: { waiting: number; failed: number; working: boolean }): RowMarkKind | null {
  return waiting > 0 ? 'needs' : failed > 0 ? 'failed' : working ? 'running' : null;
}
export function RowMark({ kind, label, quiet = false, title }: { kind: RowMarkKind; label: string; quiet?: boolean | undefined; title?: string | undefined }) {
  if (kind === 'running') {
    return (
      <svg role="img" aria-label={label} data-row-mark-kind="running" data-loader-mark={quiet ? 'quiet' : 'moving'} viewBox="0 0 16 16" fill="none"
        className={cn('size-icon-status shrink-0', quiet ? 'opacity-(--idx-effect-disabled-opacity)' : 'animate-loader')}>
        {title ? <title>{title}</title> : null}
        <circle cx="8" cy="8" r="6.5" strokeWidth="1.5" className="stroke-foreground/15" />
        <path d="M8 1.5a6.5 6.5 0 0 1 6.5 6.5" strokeWidth="1.5" strokeLinecap="round" className="stroke-accent-text" />
      </svg>
    );
  }
  // ticket 1748: a waiting chat wears a 14 px filled triangle, a failed one a cross: a shape plus the reason word at the row's right edge, never colour alone. No dot, no halo.
  const failed = kind === 'failed';
  return (
    <span role="img" aria-label={label} data-row-mark-kind={kind} data-row-mark-shape={failed ? 'cross' : 'triangle'} {...(title ? { title } : {})} className={cn('inline-flex size-3.5 shrink-0 items-center justify-center', failed ? 'text-danger' : 'text-attn')}>
      {failed
        ? <X aria-hidden strokeWidth={2} className="size-3.5" />
        : <svg aria-hidden viewBox="0 0 24 24" className="size-3.5"><polygon points="12,2 22,21 2,21" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>}
    </span>
  );
}

/**
 * ticket 1748: the 2 px edge at the left of a waiting or failed row. The colour is the one `ATTENTION_VISUAL` names for the reason (amber for a wait, red for a
 * failure); the literal class strings below are only what lets the build see them.
 */
const RAIL_CLASS: Readonly<Record<string, string>> = {
  'bg-attn': 'before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-full before:bg-attn',
  'bg-danger': 'before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-full before:bg-danger',
};
export function rowRail(kind: RowMarkKind | null): string | undefined {
  if (kind !== 'needs' && kind !== 'failed') return undefined;
  const rail = ATTENTION_VISUAL.reason[kind === 'failed' ? 'error' : 'approve'].rail;
  return rail ? RAIL_CLASS[rail] : undefined;
}

/** ticket 1748: "1 of N" on the Next up line, in the amber ink of a wait. */
export function WaitCounter({ text }: { text: string }) {
  return <span data-testid="next-up-counter" className="shrink-0 whitespace-nowrap type-caption tabular-nums text-attn-text">{text}</span>;
}

/** ticket 1748: the reason word at a waiting row's right edge (Approve, Question, Plan, Failed), amber or red ink, in the place the time takes when nothing waits. */
export function ReasonWord({ reason, rest = true, className }: { reason: WaitReason; /** At a row's right edge the word leaves while the row is hovered (the time and the actions take its place). */ rest?: boolean; className?: string }) {
  const failed = reason === 'error';
  return <span data-row-reason={reason} {...(rest ? { 'data-reveal-out': '' } : {})} className={cn('inline-flex shrink-0 whitespace-nowrap type-caption', rest && 'pl-2', failed ? 'text-danger-text' : 'text-attn-text', className)}>{SIDEBAR_COLUMN.nextUp.reason[reason]}</span>;
}

/** The short state word beside a chat row's time (where the row has room): Needs you, Working, Failed, Done. Idle has none. */
export const STATE_WORD: Readonly<Partial<Record<GlyphKind, { word: string; tone: string }>>> = {
  approval: { word: SIDEBAR_COLUMN.nextUp.reason.approve, tone: STATUS_RULE.waiting.inkClass },
  'approval-safe': { word: SIDEBAR_COLUMN.nextUp.reason.approve, tone: STATUS_RULE.waiting.inkClass },
  'approval-serious': { word: SIDEBAR_COLUMN.nextUp.reason.approve, tone: STATUS_RULE.waiting.inkClass },
  answer: { word: SIDEBAR_COLUMN.nextUp.reason.question, tone: STATUS_RULE.waiting.inkClass },
  input: { word: SIDEBAR_COLUMN.nextUp.reason.question, tone: STATUS_RULE.waiting.inkClass },
  plan: { word: SIDEBAR_COLUMN.nextUp.reason.plan, tone: STATUS_RULE.waiting.inkClass },
  limit: { word: SIDEBAR_COLUMN.nextUp.reason.limit, tone: STATUS_RULE.waiting.inkClass },
  error: { word: SIDEBAR_COLUMN.nextUp.reason.error, tone: STATUS_RULE.failed.inkClass },
  working: { word: STATUS_RULE.running.label, tone: 'text-sidebar-muted-foreground' },
  running: { word: STATUS_RULE.running.label, tone: 'text-sidebar-muted-foreground' },
  done: { word: STATUS_RULE.done.label, tone: 'text-sidebar-muted-foreground' },
  unread: { word: STATUS_RULE.done.label, tone: 'text-sidebar-muted-foreground' },
};
export function StateWord({ kind, stopped = false }: { kind: GlyphKind; stopped?: boolean }) {
  const w = stopped ? { word: STATUS_RULE.stopped.label, tone: STATUS_RULE.stopped.inkClass } : STATE_WORD[kind];
  if (!w) return null;
  // ticket 1159: Needs you (and Limit) show at every sidebar width; the other words only where there is room.
  const always = w.tone === 'text-attn-text';
  return <span data-state-word={w.word} className={cn('shrink-0 whitespace-nowrap text-xs', always ? 'inline' : 'hidden @3xs:inline', w.tone)}>{w.word}</span>;
}

/** The leading slot of a chat row (control class): a 14 px mark and an 8 px gap, so the title starts 22 px in. */
export const LEADING = '[&_[data-row-leading]]:w-5.5 [&_[data-row-leading]]:justify-items-start [&_[data-row-leading]]:pr-2';

/**
 * The agent the chat runs on now: 14 px, always shown (the default agent too, ticket 1746: it tells chats apart); in a chat row it sits in its own fixed slot at the right, before the time. A terminal-only chat has no agent and
 * shows the terminal icon in the same slot. Quiet at rest, full strength on a hovered or selected row.
 */
export function RowAgentMark({ session, mono = false }: { session: Session; /** ticket 1746: the sidebar's chat rows draw it monochrome until the person chooses Colour. */ mono?: boolean }) {
  const cls = 'size-3.5 opacity-80 transition-quick group-hover/row:opacity-100 in-data-[selected]:opacity-100';
  // Decorative to a screen reader: the row's own description already names the agent, and the mark must not prefix the chat's name.
  if (session.kind === 'shell') return <SquareTerminal aria-hidden data-row-agent="terminal" className={cn(cls, 'text-sidebar-subtle-foreground')} />;
  const profiles = useIdx((st) => st.profiles);
  // Codex and DeepSeek chats are not one of the five the mark helper names; their own kind still has a mark.
  const own = agentOfSession(session, profiles) ?? (session.kind in CLI_MARK.names ? (session.kind as AgentChoice) : undefined);
  return <span aria-hidden className="inline-flex"><CliMark session={session} {...(own ? { agent: own } : {})} always {...(mono ? { monoUnlessChosen: true } : {})} className={cn(cls, '[&_svg]:size-3.5')} /></span>;
}

