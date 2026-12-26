import { FileX } from 'lucide-react';
import { cn } from '../lib/cn';
import { fileIconLightName, fileIconName, fileIconUrl } from '../lib/fileIcon';

export interface FileIconProps {
  /** The file or folder name (the last path part is used). */
  name: string;
  kind?: 'file' | 'dir' | 'other';
  /** A folder shows its open icon while expanded. */
  open?: boolean;
  className?: string;
}

/**
 * tickets 1777, 1794: the one file-type / folder icon (Material Icon Theme, the full upstream set, own hues toned by the `file-icon-*` effect tokens so a long
 * tree stays quiet in dark and light). Decorative: the row's text names the item.
 */
export function FileIcon({ name, kind = 'file', open = false, className }: FileIconProps) {
  if (kind === 'other') return <FileX aria-hidden data-testid="file-icon" data-icon="special" className={cn('size-icon-sm shrink-0 text-muted-foreground', className)} />;
  const parts = name.split('/').filter(Boolean);
  const path = parts.slice(-2).join('/') || name;
  const icon = fileIconName(path, kind === 'dir', open);
  const light = fileIconLightName(path, kind === 'dir', open);
  const look = 'size-icon-sm shrink-0 select-none opacity-(--idx-effect-file-icon-opacity) [filter:saturate(var(--idx-effect-file-icon-saturate))]';
  // Where the theme has a light-background icon, the plain one is hidden in the light theme and the light one in the dark theme.
  return (
    <>
      <img alt="" aria-hidden draggable={false} data-testid="file-icon" data-icon={icon} src={fileIconUrl(icon)}
        className={cn(look, light && 'not-dark:hidden', className)} />
      {light && <img alt="" aria-hidden draggable={false} data-testid="file-icon-light" data-icon={light} src={fileIconUrl(light)}
        className={cn(look, 'hidden not-dark:inline', className)} />}
    </>
  );
}
