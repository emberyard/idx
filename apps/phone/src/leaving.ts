import { useEffect, useRef, useState } from 'react';

/**
 * IDX-1256: a list item that goes away (an answered request, a chat that no longer waits) stays one short exit animation longer,
 * marked `leaving`, so it fades out instead of vanishing. With reduced motion the stay is zero. It is never clickable while leaving.
 */
export function useLeaving<T>(items: readonly T[], keyOf: (x: T) => string, ms: number): Array<{ item: T; leaving: boolean }> {
  const [gone, setGone] = useState<ReadonlyMap<string, T>>(new Map());
  const prev = useRef<ReadonlyMap<string, T>>(new Map());
  const now = new Map(items.map((x) => [keyOf(x), x] as const));
  useEffect(() => {
    // No matchMedia (a test page) counts as reduced motion: nothing lingers.
    const reduce = typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches;
    const left = [...prev.current].filter(([k]) => !now.has(k));
    prev.current = now;
    if (left.length === 0 || reduce || ms <= 0) return undefined;
    setGone((g) => new Map([...g, ...left]));
    const t = window.setTimeout(() => setGone((g) => { const n = new Map(g); for (const [k] of left) n.delete(k); return n; }), ms);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.map(keyOf).join('\u0000')]);
  const out = items.map((item) => ({ item, leaving: false }));
  for (const [k, item] of gone) if (!now.has(k)) out.push({ item, leaving: true });
  return out;
}
