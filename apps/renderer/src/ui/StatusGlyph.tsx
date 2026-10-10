import { cn } from '../lib/cn';
export type GlyphKind = 'working' | 'approval' | 'input' | 'plan' | 'done' | 'error' | 'idle';
const cls: Record<GlyphKind, string> = {
  working: 'bg-status-working animate-pulse-status',
  approval: 'bg-status-approval',
  input: 'bg-status-input',
  plan: 'bg-status-plan',
  done: 'bg-status-done',
  error: 'bg-status-error',
  idle: 'bg-muted-foreground/40',
};
export function StatusGlyph({ kind, label }: { kind: GlyphKind; label: string }) {
  return <span role="img" aria-label={label} className={cn('inline-block size-2 shrink-0 rounded-full', cls[kind])} />;
}
