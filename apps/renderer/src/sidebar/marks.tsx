import type { ReactNode } from 'react';
import { cn } from '../lib/cn';
import { StatusGlyph, Tooltip, type GlyphKind } from '../ui';
import { formatAge } from '../lib/format';
import { modeIcon } from '../composer/modeIcons';
import { permissionModeInfo } from '#config';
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
  const full = `${what}: ${when.toLocaleString()}`;
  return (
    <Tooltip label={full}>
      <time data-age dateTime={when.toISOString()} aria-label={full} className="type-caption text-muted-foreground opacity-40 tabular-nums">
        {formatAge(now - at)}
      </time>
    </Tooltip>
  );
}

/**
 * Mode: one small badge on a chat row and a project row (rowDetail.modeBadge). ticket 1171: the same icon, word and bars as the composer
 * chip, and red (`danger`) for Bypass on BOTH the chat row and the project row: a chat in the mode that never asks must never look like
 * any other chat. The older "never red on a chat row" rule (ticket 617 / 630) is retired. Other modes are ink; amber is never a mode.
 */
export function ModeBadge({ info }: { info: ModeBadgeInfo; /** Kept so older call sites compile; the word is the hover text, never a pill. */ compact?: boolean }) {
  const Icon = modeIcon(permissionModeInfo(info.mode).icon);
  // Ticket 1183 (R3-24): one status-size glyph. Bypass is a red shield; the word is the tooltip. No tinted pill, no signal bars.
  return (
    <span data-mode-badge={info.danger ? 'danger' : 'mode'} data-mode={info.mode} role="img" aria-label={info.hint} title={info.label} className={cn('inline-flex shrink-0', info.danger ? 'text-danger-text' : 'text-sidebar-muted-foreground')}>
      <Icon aria-hidden className="size-icon-status" />
    </span>
  );
}

/** Section header: the one style for This project, Other projects, Chats and Needs you (sentence case, muted, count after a space). */
export function SectionLabel({ label, count }: { label: string; count?: ReactNode }) {
  return (
    <>
      <span className="type-caption shrink-0 whitespace-nowrap text-muted-foreground">{label}</span>
      {count !== undefined && count !== null ? <span data-section-count className="min-w-0 truncate whitespace-nowrap type-caption tabular-nums text-muted-foreground">{' '}{count}</span> : null}
    </>
  );
}

/** The header row geometry shared by every section (folds pass the same classes to Fold's header). */
export const SECTION_HEADER = 'h-control-sm min-h-0 overflow-hidden pl-1.5 text-sidebar-muted-foreground hover:text-sidebar-foreground';

/**
 * ticket 1159: the state mark of a chat row, drawn the same in the sidebar, Home and the chat lists. A shaped icon (the 12-point status box)
 * for a chat that needs you, works, failed or finished; an idle chat gets NO mark (no hollow circle): its place stays empty so titles line up.
 */
/** ticket 1183: the glyph a chat LIST row wears (sidebar, Needs you group, palette): High risk and a new reply keep the card and the pill, the row is amber or green. */
export const listGlyph = (kind: GlyphKind): GlyphKind => (kind === 'unread' ? 'done' : NEEDS_YOU_KINDS.has(kind) ? 'approval' : kind);
/** ticket 1183 (R2A2): every kind of "this waits on you" (a request of any risk, a question, a plan, a stuck or failing check) is ONE sign, the filled amber triangle; the reason is the word and the card. */
const NEEDS_YOU_KINDS: ReadonlySet<GlyphKind> = new Set<GlyphKind>(['approval', 'approval-safe', 'approval-serious', 'input', 'plan', 'answer']);

export function ChatMark({ kind, label, title, quiet, className }: { kind: GlyphKind; label: string; title?: string | undefined; quiet?: boolean | undefined; className?: string | undefined }) {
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

/** The short state word beside a chat row's time (where the row has room): Needs you, Working, Failed, Done. Idle has none. */
export const STATE_WORD: Readonly<Partial<Record<GlyphKind, { word: string; tone: string }>>> = {
  approval: { word: 'Needs you', tone: 'text-attn-text' },
  'approval-safe': { word: 'Needs you', tone: 'text-attn-text' },
  'approval-serious': { word: 'Needs you', tone: 'text-attn-text' },
  answer: { word: 'Question', tone: 'text-attn-text' },
  input: { word: 'Question', tone: 'text-attn-text' },
  plan: { word: 'Plan', tone: 'text-attn-text' },
  limit: { word: 'Limit', tone: 'text-attn-text' },
  error: { word: 'Failed', tone: 'text-danger-text' },
  working: { word: 'Working', tone: 'text-sidebar-muted-foreground' },
  running: { word: 'Working', tone: 'text-sidebar-muted-foreground' },
  done: { word: 'Done', tone: 'text-sidebar-muted-foreground' },
  unread: { word: 'Done', tone: 'text-sidebar-muted-foreground' },
};
export function StateWord({ kind }: { kind: GlyphKind }) {
  const w = STATE_WORD[kind];
  if (!w) return null;
  // ticket 1159: Needs you (and Limit) show at every sidebar width; the other words only where there is room.
  const always = w.tone === 'text-attn-text';
  return <span data-state-word={w.word} className={cn('shrink-0 whitespace-nowrap text-xs', always ? 'inline' : 'hidden @3xs:inline', w.tone)}>{w.word}</span>;
}
