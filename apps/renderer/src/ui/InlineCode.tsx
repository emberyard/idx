/**
 * ticket 1175 (polish X1): inline code is a faint tint (`overlay-hover`) with radius xs, no border, no vertical padding: never a black slab. One look for the
 * transcript (chat/Markdown.tsx) and for copy that names a command (menu descriptions, settings help).
 */
export const INLINE_CODE = 'rounded-xs bg-overlay-hover px-1 font-mono text-code-inline text-foreground wrap-anywhere';

/** ticket 82: copy that names a command in `backticks` shows it as code, never as literal backticks. */
export function InlineCode({ text }: { text: string }) {
  return <>{text.split('`').map((part, i) => (i % 2 === 1 ? <code key={i} className={INLINE_CODE}>{part}</code> : part))}</>;
}
