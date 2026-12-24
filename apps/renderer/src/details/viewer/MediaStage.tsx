import { type RefObject, useEffect, useRef } from 'react';
import { cn } from '../../lib/cn';
import type { Size } from './PictureStage';

/**
 * ticket 1247, 1899: a video or a sound, played by the app's own player inside the panel. A new version of the file starts where the last one
 * was, playing if it was playing. One that does not play says so (`onBroken`).
 */
export function MediaStage({ src, kind, player, onBroken, onShown }: { src: string; kind: 'video' | 'audio'; player: RefObject<HTMLMediaElement | null>; onBroken(): void; onShown(size: Size, seconds: number): void }) {
  const resume = useRef<{ at: number; playing: boolean } | null>(null);
  const was = useRef(src);
  if (was.current !== src) {
    const el = player.current;
    if (el) resume.current = { at: el.currentTime, playing: !el.paused && !el.ended };
    was.current = src;
  }
  const ready = (el: HTMLMediaElement): void => {
    const r = resume.current;
    resume.current = null;
    if (r) { el.currentTime = Math.min(r.at, el.duration || r.at); if (r.playing) void el.play().catch(() => undefined); }
    onShown(el instanceof HTMLVideoElement ? { w: el.videoWidth, h: el.videoHeight } : { w: 0, h: 0 }, el.duration);
  };
  useEffect(() => () => { player.current?.pause(); }, [player]);
  const common = { src, controls: true, preload: 'metadata', onError: onBroken, onLoadedMetadata: (e: { currentTarget: HTMLMediaElement }) => ready(e.currentTarget) } as const;
  return (
    <div data-testid="media-stage" data-kind={kind} className={cn('flex min-h-0 min-w-0 flex-1 bg-well', kind === 'video' ? 'items-center justify-center' : 'items-start p-3')}>
      {kind === 'video'
        ? <video ref={player as RefObject<HTMLVideoElement | null>} {...common} playsInline className="max-h-full max-w-full" />
        : <audio ref={player as RefObject<HTMLAudioElement | null>} {...common} className="w-full" />}
    </div>
  );
}
