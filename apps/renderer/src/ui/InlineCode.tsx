/** ticket 82: copy that names a command in `backticks` shows it as code, never as literal backticks. */
export function InlineCode({ text }: { text: string }) {
  return <>{text.split('`').map((part, i) => (i % 2 === 1 ? <code key={i} className="rounded-sm bg-well px-1 font-mono text-well-foreground">{part}</code> : part))}</>;
}
