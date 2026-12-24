import { VIEWER } from '@idx/protocol/config-viewer';
import { Play } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { cn } from '../../lib/cn';
import { basename, fileUrl } from '../../lib/fileUrl';
import { Tooltip } from '../../ui';
import { fileKindOf } from '../fileKinds';

/** ticket 1899: every picture and video of the set, small, under the one on screen. Only there when there are at least two. */
export function FilmStrip({ files, current, rev, onPick }: { files: readonly string[]; current: string; /** Draws the current one's thumbnail again when its file changed. */ rev: string; onPick(path: string): void }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current;
    const on = el?.querySelector<HTMLElement>('[aria-current]');
    if (el && on) el.scrollTo({ left: on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2, behavior: 'auto' });
  }, [current, files.length]);
  return (
    <div ref={row} role="group" aria-label={VIEWER.copy.strip} data-testid="film-strip" className="relative flex shrink-0 gap-1.5 overflow-x-auto border-t border-separator px-3 py-2">
      {files.map((f) => {
        const on = f === current;
        return (
          <Tooltip bare key={f} label={basename(f)}>
            <button type="button" aria-label={basename(f)} aria-current={on || undefined} data-strip-file={f} onClick={() => { if (!on) onPick(f); }}
              className={cn('relative h-12 w-16 shrink-0 overflow-hidden rounded-sm bg-well opacity-60 transition-quick hover:ring-1 hover:ring-border focus-ring', on && 'opacity-100 ring-2 ring-ring ring-inset')}>
              {fileKindOf(f) === 'video'
                ? <><video src={fileUrl(f)} preload="metadata" muted tabIndex={-1} aria-hidden className="pointer-events-none size-full object-cover" /><Play aria-hidden className="absolute inset-0 m-auto size-icon fill-current text-foreground" /></>
                : <img src={on && rev ? `${fileUrl(f)}?v=${rev}` : fileUrl(f)} alt="" loading="lazy" decoding="async" draggable={false} className="size-full object-cover" />}
              {on ? <span aria-hidden className="absolute inset-0 rounded-sm ring-2 ring-ring ring-inset" /> : null}
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}
