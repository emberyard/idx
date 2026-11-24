import { useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { FIELD_HOVER } from './fieldHover';

export interface InlineEditProps {
  value: string;
  /** Accessible name of the field (e.g. "Rename project"). */
  label: string;
  /** Called once: the trimmed new text, or null when cancelled / empty / unchanged. */
  onDone: (next: string | null) => void;
  className?: string;
}

/** A one-line rename field: focused and selected on mount; Enter or blur saves, Esc cancels. */
export function InlineEdit({ value, label, onDone, className }: InlineEditProps) {
  const ref = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(value);
  const finished = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const t = text.trim();
    onDone(save && t && t !== value ? t : null);
  };
  return (
    <input
      ref={ref}
      aria-label={label}
      value={text}
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      }}
      onBlur={() => finish(true)}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        'min-h-control-sm min-w-0 rounded-md border border-field-border bg-transparent px-2 text-sm text-foreground transition-quick', FIELD_HOVER,
        'focus-ring',
        className,
      )}
    />
  );
}
