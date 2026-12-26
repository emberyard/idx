import { useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';

export interface InlineEditProps {
  value: string;
  /** Accessible name of the field (e.g. "Rename project"). */
  label: string;
  /** Called once: the trimmed new text, or null when cancelled / unchanged (and, unless `allowEmpty`, when empty). */
  onDone: (next: string | null) => void;
  /** A blank save is a real answer (it clears a custom name) instead of a cancel. */
  allowEmpty?: boolean;
  className?: string;
}

/**
 * ticket 1799: the ONE inline rename field (sidebar chat / project rows, project tabs, chat header, chat lists, accounts, sections).
 * It is calm: a soft fill and the standard focus ring, no border box, the row's own font and rounding, and a small bleed (negative margin, same padding)
 * so the text sits exactly where the title text was and the row never jumps. The whole text (emoji included) is the value, selected on open.
 * Enter saves, Esc cancels, blur saves, an empty field cancels, and nothing is decided while an IME is composing.
 * Place it in a row through `Row`'s `editor` slot, so the row keeps its indent, marks and height.
 */
export function InlineEdit({ value, label, onDone, allowEmpty = false, className }: InlineEditProps) {
  const ref = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(value);
  const finished = useRef(false);
  const composing = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
    if (ref.current) ref.current.scrollLeft = 0; // ticket 1802: select-all scrolls to the end; the start of the title stays in view
  }, []);
  const finish = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const t = text.trim();
    onDone(save && (t || allowEmpty) && t !== value ? t : null);
  };
  return (
    <input
      ref={ref}
      data-testid="inline-edit"
      aria-label={label}
      value={text}
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={() => { composing.current = false; }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (composing.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      }}
      onBlur={() => { if (!composing.current) finish(true); }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className={cn(
        'type-ui -mx-1.5 min-w-0 rounded-md border-0 bg-overlay-hover px-1.5 py-0.5 text-foreground shadow-none outline-none transition-quick',
        'focus-ring',
        className,
      )}
    />
  );
}
