import { formatShortcut } from '../lib/format';
export function Kbd({ keys }: { keys: string }) {
  return (
    <kbd className="inline-flex h-kbd min-w-kbd items-center justify-center rounded-sm bg-muted px-1 font-sans text-xs text-muted-foreground">
      {formatShortcut(keys)}
    </kbd>
  );
}
