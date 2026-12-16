import { FileX } from 'lucide-react';
import { cn } from '../lib/cn';
import { fileIconName, fileIconUrl } from '../lib/fileIcon';

export interface FileIconProps {
  /** The file or folder name (the last path part is used). */
  name: string;
  kind?: 'file' | 'dir' | 'other';
  /** A folder shows its open icon while expanded. */
  open?: boolean;
  className?: string;
}

/**
 * ticket 1777: the one file-type / folder icon (Material Icon Theme subset, own hues toned by the `file-icon-*` effect tokens so a long
 * tree stays quiet in dark and light). Decorative: the row's text names the item.
 */
export function FileIcon({ name, kind = 'file', open = false, className }: FileIconProps) {
  if (kind === 'other') return <FileX aria-hidden data-testid="file-icon" data-icon="special" className={cn('size-icon-sm shrink-0 text-muted-foreground', className)} />;
  const base = name.split('/').filter(Boolean).at(-1) ?? name;
  const icon = fileIconName(base, kind === 'dir', open);
  return (
    <img alt="" aria-hidden draggable={false} data-testid="file-icon" data-icon={icon} src={fileIconUrl(icon)}
      className={cn('size-icon-sm shrink-0 select-none opacity-(--idx-effect-file-icon-opacity) [filter:saturate(var(--idx-effect-file-icon-saturate))]', className)} />
  );
}
