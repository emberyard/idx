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
export function StatusGlyph({ kind, label }: { kind: GlyphKind; label: string }) {
  // ticket 230: a coloured dot alone says nothing: hover (title) names it and says what it means; the label stays its accessible name.
  return <span role="img" aria-label={label} title={STATUS_HINTS[kind]} className={cn('inline-block size-2 shrink-0 rounded-full', cls[kind])} />;
}
