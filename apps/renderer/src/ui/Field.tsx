import { type ReactNode, useId } from 'react';
import { cn } from '../lib/cn';

/**
 * ticket 1164 (wave 3 kit): label, control, help and error as one unit that owns the ids. `children` is a function so the control gets exactly the
 * attributes it needs (`id`, `aria-describedby`, `aria-invalid`); the label is a real `<label>`. Help is one short line (80 characters, R11) in muted ink;
 * an error replaces it, in `danger-text`, and is announced politely.
 */
export const FIELD_VARIANTS = ['default'] as const;
export interface FieldControlProps { id: string; 'aria-describedby': string | undefined; 'aria-invalid': true | undefined }
export interface FieldProps {
  label: string;
  help?: string;
  error?: string;
  children: (control: FieldControlProps) => ReactNode;
  className?: string;
}
export function Field({ label, help, error, children, className }: FieldProps) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error ?? help;
  return (
    <div data-kit="field" data-variant="default" data-invalid={error ? true : undefined} className={cn('flex min-w-0 flex-col gap-1', className)}>
      <label htmlFor={id} className="type-ui font-medium text-foreground">{label}</label>
      {children({ id, 'aria-describedby': note ? noteId : undefined, 'aria-invalid': error ? true : undefined })}
      {note ? <p id={noteId} role={error ? 'alert' : undefined} className={cn('type-meta', error ? 'text-danger-text' : 'text-muted-foreground')}>{note}</p> : null}
    </div>
  );
}
