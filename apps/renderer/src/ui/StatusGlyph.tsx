import { STATUS_HINTS } from '#config';
import { cn } from '../lib/cn';
export type GlyphKind = 'working' | 'approval' | 'input' | 'plan' | 'done' | 'error' | 'idle';
const cls: Record<GlyphKind, string> = {
  working: 'bg-status-working animate-pulse-status',
  approval: 'bg-status-approval',
  input: 'bg-status-input',
  plan: 'bg-status-plan',
  done: 'bg-status-done',
  error: 'bg-status-error',
  idle: 'bg-status-idle',
};
/** ticket 232: the outline of a stopped chat's dot (same colour, no fill). */
const ring: Record<GlyphKind, string> = {
  working: 'border-status-working', approval: 'border-status-approval', input: 'border-status-input', plan: 'border-status-plan',
  done: 'border-status-done', error: 'border-status-error', idle: 'border-status-idle',
};
/** ticket 230: a coloured dot alone says nothing, so the hover title says what it means (STATUS_HINTS) unless the caller gives its own.
 * `hollow` (ticket 232): a chat whose process is stopped, a quiet outline instead of a filled dot; `title` is its hover text. */
export function StatusGlyph({ kind, label, hollow = false, title }: { kind: GlyphKind; label: string; hollow?: boolean; title?: string }) {
  return (
    <span role="img" aria-label={label} title={title ?? STATUS_HINTS[kind]} {...(hollow ? { 'data-stopped': true } : {})}
      className={cn('inline-block size-2 shrink-0 rounded-full', hollow ? cn('border bg-transparent', ring[kind]) : cls[kind])} />
  );
}
