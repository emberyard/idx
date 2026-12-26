import { DETAILS } from '#config';
import { VIEWER } from '@idx/protocol/config-viewer';
import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../../lib/cn';
import { basename } from '../../lib/fileUrl';
import { keepPlace, placeOf, type Zoom } from './places';

export interface Size { w: number; h: number }
export interface Area { x: number; y: number; w: number; h: number }
const clampZoom = (z: number): number => Math.min(VIEWER.zoomMax, Math.max(VIEWER.zoomMin, z));

/** What "fit" is for this picture in this box: whole, never enlarged; a page capture that would be a thin strip is fitted to the width. */
export function fitPercent(pic: Size, box: Size): number {
  if (pic.w <= 0 || pic.h <= 0 || box.w <= 0 || box.h <= 0) return 100;
  const wide = Math.min(1, box.w / pic.w);
  const whole = Math.min(wide, box.h / pic.h);
  return (pic.w * whole < box.w * VIEWER.tallShare && whole < wide ? wide : whole) * 100;
}
/** The next zoom step in one direction from where the picture is drawn now. */
export function zoomStep(now: number, dir: 1 | -1): number {
  const steps = VIEWER.zoomSteps;
  return dir === 1 ? steps.find((s) => s > now + 0.5) ?? steps.at(-1)! : steps.findLast((s) => s < now - 0.5) ?? steps[0]!;
}

/**
 * ticket 1899: a picture as a viewer shows it: fitted, or at any zoom; pinch (or ⌘ and scroll) zooms at the pointer, a drag moves it, a click
 * switches between fit and actual size at the point clicked. A new version of the file is loaded behind the one on screen and swapped in when
 * it is ready: no flash, and the zoom and the place stay. `pointing`: a drag marks an area instead.
 */
export function PictureStage({ path, src, converted = false, zoom, onZoom, onShown, onBroken, pointing = false, onArea }: {
  path: string; src: string; converted?: boolean; zoom: Zoom; onZoom(z: Zoom): void;
  /** The picture's own size and the percent it is drawn at. */
  onShown(size: Size, percent: number): void; onBroken(): void; pointing?: boolean; onArea?: ((a: Area, of: Size) => void) | undefined;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Size>({ w: 0, h: 0 });
  const [shown, setShown] = useState<{ src: string; size: Size } | null>(null);
  const [mark, setMark] = useState<Area | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    // The box itself, not its content width: a scroll bar coming or going must not change what fits.
    const read = (): void => setRoom((r) => (r.w === el.offsetWidth && r.h === el.offsetHeight ? r : { w: el.offsetWidth, h: el.offsetHeight }));
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const size = shown?.size ?? { w: 0, h: 0 };
  const percent = zoom === 'fit' ? fitPercent(size, room) : zoom;
  const w = Math.round((size.w * percent) / 100);
  const h = Math.round((size.h * percent) / 100);
  const told = useRef(onShown);
  told.current = onShown;
  useEffect(() => { if (size.w > 0 && room.w > 0) told.current(size, percent); }, [size.w, size.h, percent, room.w]); // eslint-disable-line react-hooks/exhaustive-deps

  // The point of the picture that must stay under the pointer through a zoom.
  const hold = useRef<{ fx: number; fy: number; px: number; py: number } | null>(null);
  const holdAt = useCallback((clientX: number, clientY: number): void => {
    const el = box.current;
    const pic = el?.querySelector<HTMLElement>('[data-picture-shown]')?.getBoundingClientRect();
    if (!el || !pic || pic.width === 0) return;
    const b = el.getBoundingClientRect();
    hold.current = { fx: (clientX - pic.left) / pic.width, fy: (clientY - pic.top) / pic.height, px: clientX - b.left, py: clientY - b.top };
  }, []);
  useLayoutEffect(() => {
    const el = box.current;
    const at = hold.current;
    hold.current = null;
    if (!el || w === 0) return;
    if (at) { el.scrollLeft = Math.max(0, (room.w - w) / 2) + at.fx * w - at.px; el.scrollTop = Math.max(0, (room.h - h) / 2) + at.fy * h - at.py; }
  }, [w, h]); // eslint-disable-line react-hooks/exhaustive-deps
  // Back on a picture seen before: where it was left.
  const placed = useRef(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (placed.current || !el || w === 0) return;
    placed.current = true;
    const p = placeOf(path);
    el.scrollTop = p.top; el.scrollLeft = p.left;
  }, [w, path]);

  const live = useRef({ percent, onZoom, holdAt });
  live.current = { percent, onZoom, holdAt };
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const wheel = (e: WheelEvent): void => {
      if (!e.ctrlKey && !e.metaKey) return; // a plain scroll moves the picture
      e.preventDefault();
      live.current.holdAt(e.clientX, e.clientY);
      live.current.onZoom(clampZoom(live.current.percent * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002))));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  const pans = w > room.w || h > room.h;
  const press = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const el = box.current;
    const pic = el?.querySelector<HTMLElement>('[data-picture-shown]');
    if (e.button !== 0 || !el || !pic) return;
    // The scroll bars keep their own press.
    const b = el.getBoundingClientRect();
    if (e.clientX - b.left > el.clientWidth || e.clientY - b.top > el.clientHeight) return;
    const from = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    const inPicture = (x: number, y: number): { x: number; y: number } => {
      const r = pic.getBoundingClientRect();
      const k = size.w / r.width;
      return { x: Math.min(size.w, Math.max(0, (x - r.left) * k)), y: Math.min(size.h, Math.max(0, (y - r.top) * k)) };
    };
    const areaTo = (x: number, y: number): Area => {
      const a = inPicture(from.x, from.y); const c = inPicture(x, y);
      return { x: Math.round(Math.min(a.x, c.x)), y: Math.round(Math.min(a.y, c.y)), w: Math.round(Math.abs(a.x - c.x)), h: Math.round(Math.abs(a.y - c.y)) };
    };
    let moved = false;
    try { el.setPointerCapture(e.pointerId); } catch { /* a synthetic press */ }
    const move = (m: PointerEvent): void => {
      if (!moved && Math.hypot(m.clientX - from.x, m.clientY - from.y) < VIEWER.dragSlopPx) return;
      moved = true;
      if (pointing) { setMark(areaTo(m.clientX, m.clientY)); return; }
      el.dataset.panning = '';
      el.scrollLeft = from.left - (m.clientX - from.x); el.scrollTop = from.top - (m.clientY - from.y);
    };
    const end = (m: PointerEvent): void => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', cancel);
      delete el.dataset.panning;
      if (pointing) {
        const a = areaTo(m.clientX, m.clientY);
        setMark(null);
        if (moved && a.w >= VIEWER.areaMinPx && a.h >= VIEWER.areaMinPx) onArea?.(a, size);
        return;
      }
      if (moved || !(e.target instanceof Element) || !e.target.closest('[data-picture-shown]')) return;
      holdAt(m.clientX, m.clientY);
      onZoom(zoom === 'fit' && Math.round(percent) !== 100 ? 100 : 'fit');
    };
    const cancel = (): void => { moved = true; setMark(null); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', cancel); delete el.dataset.panning; };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', cancel);
  };

  return (
    <div ref={box} data-testid="image-stage" data-pointing={pointing || undefined} onPointerDown={press}
      onScroll={(e) => { if (placed.current) keepPlace(path, { top: e.currentTarget.scrollTop, left: e.currentTarget.scrollLeft }); }}
      className={cn('relative min-h-0 min-w-0 flex-1 touch-none overflow-auto bg-well select-none', pointing ? 'cursor-crosshair' : pans ? 'cursor-grab data-panning:cursor-grabbing' : 'cursor-zoom-in')}>
      <div className="grid min-h-full min-w-full place-items-center" style={{ width: pans ? Math.max(w, 0) : undefined, height: pans ? Math.max(h, 0) : undefined }}>
        <div className="relative" style={{ width: w, height: h }}>
          {/* The one on screen and, while a new version loads, the next one behind it: the same element becomes the shown one. */}
          {[...new Set([shown?.src, src].filter((x): x is string => !!x))].map((s) => (
            <img key={s} src={s} draggable={false} alt={s === src ? DETAILS.file.copy.imageAlt(basename(path)) : ''} aria-hidden={s !== src || undefined}
              data-testid={s === (shown?.src ?? src) ? 'image-picture' : undefined} data-picture-shown={s === shown?.src ? '' : undefined} {...(converted ? { 'data-converted': '' } : {})}
              onLoad={(e) => { if (s === src) setShown({ src: s, size: { w: e.currentTarget.naturalWidth || 1, h: e.currentTarget.naturalHeight || 1 } }); }}
              onError={() => { if (s === src) onBroken(); }}
              className={cn('idx-checker absolute inset-0 block size-full max-w-none', s !== shown?.src && 'invisible')} />
          ))}
          {mark ? <span aria-hidden data-testid="picture-mark" className="pointer-events-none absolute border border-ring bg-selection/40" style={{ left: `${(mark.x / size.w) * 100}%`, top: `${(mark.y / size.h) * 100}%`, width: `${(mark.w / size.w) * 100}%`, height: `${(mark.h / size.h) * 100}%` }} /> : null}
        </div>
      </div>
    </div>
  );
}
