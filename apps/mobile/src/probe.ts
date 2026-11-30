import { createContext, useCallback, useContext, useEffect, useRef } from 'react';
import { Dimensions, Keyboard, type Insets } from 'react-native';
import { checkLayout, type Finding, type Frame, type Probed } from './layoutRules';

/**
 * IDX-1354: the pictures build measures its own layout. Every kit press target and every fixed bar registers here (a ref and what it is); when the
 * shots script asks, each one is measured in window points and the rules in `layoutRules.ts` run over them. A normal build registers nothing:
 * the hook returns no ref and the registry stays empty.
 */
const ON = process.env.EXPO_PUBLIC_PHONE_SHOTS === '1';
type Meta = Omit<Probed, 'x' | 'y' | 'w' | 'h'>;
type Measurable = { measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void };
const registry = new Map<object, { meta: { current: Meta }; el: Measurable }>();
let insets = { top: 0, bottom: 0, left: 0, right: 0 };
/** The shots root hands the safe-area insets over (it sits inside the SafeAreaProvider). */
export function setProbeInsets(i: typeof insets): void { insets = i; }

/** The sheet a target is drawn in (a sheet's content sits behind this provider). */
export const ProbeLayer = createContext<string | undefined>(undefined);
/** The layer path for a sheet or dock drawn inside `outer` (a dock inside the drawer is `drawer>inbox-dock`). */
export const layerIn = (outer: string | undefined, id: string): string => (outer ? `${outer}>${id}` : id);

/** The layer a strict bar gives what it draws (see `strict` in layoutRules). */
export function useOwnLayer(id: string): string { return layerIn(useContext(ProbeLayer), id); }

/** Smallest extra touch area on the sides (x) and above and below (y). */
export function slopOf(hitSlop: number | Insets | null | undefined): { x: number; y: number } {
  if (typeof hitSlop === 'number') return { x: hitSlop, y: hitSlop };
  if (!hitSlop) return { x: 0, y: 0 };
  return { x: Math.min(hitSlop.left ?? 0, hitSlop.right ?? 0), y: Math.min(hitSlop.top ?? 0, hitSlop.bottom ?? 0) };
}

/** A ref for one measured box (undefined outside the pictures build). `opts.slop` is the press target's hit slop. */
export function useProbe(kind: Meta['kind'], id: string, label: string | undefined, opts: { slop?: number | Insets | null | undefined; row?: boolean; group?: string | undefined; danger?: boolean; modal?: boolean; strict?: boolean; container?: boolean } = {}): ((el: unknown) => void) | undefined {
  const key = useRef<object>({}).current;
  const layer = useContext(ProbeLayer);
  const meta = useRef<Meta>({ kind, id, label: label ?? '', slop: { x: 0, y: 0 } });
  meta.current = { kind, id, label: label ?? '', slop: slopOf(opts.slop), row: !!opts.row, group: opts.group, danger: !!opts.danger, modal: !!opts.modal, strict: !!opts.strict, container: !!opts.container, layer };
  useEffect(() => () => { registry.delete(key); }, [key]);
  const ref = useCallback((el: unknown) => {
    if (el) registry.set(key, { meta, el: el as Measurable }); else registry.delete(key);
  }, [key]);
  return ON ? ref : undefined;
}

/** Measures every registered box now and checks the rules. */
export async function measureLayout(): Promise<{ frame: Frame; findings: Finding[]; items: Probed[] }> {
  const all = [...registry.values()];
  const items = (await Promise.all(all.map((e) => new Promise<Probed | null>((ok) => {
    if (typeof e.el.measureInWindow !== 'function') { ok(null); return; }
    const t = setTimeout(() => ok(null), 800);
    e.el.measureInWindow((x, y, w, h) => { clearTimeout(t); ok({ ...e.meta.current, x, y, w, h }); });
  })))).filter((x): x is Probed => x !== null);
  const win = Dimensions.get('window');
  const kb = Keyboard.isVisible() ? Keyboard.metrics() : undefined;
  const frame: Frame = { width: win.width, height: win.height, insets, keyboard: kb ? Math.max(0, win.height - kb.screenY) : 0 };
  return { frame, findings: checkLayout(items, frame), items };
}
