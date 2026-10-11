export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** 950 · 7.3k · 1.3M (one decimal, trailing .0 dropped). */
export function formatTokens(n: number): string {
  const short = (v: number, unit: string) => `${(Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, '')}${unit}`;
  if (n >= 1_000_000) return short(n / 1_000_000, 'M');
  if (n >= 1000) return short(n / 1000, 'k');
  return String(Math.round(n));
}

/** $1.23 · $0.05 · <$0.01 · $0.00 */
export function formatUsd(v: number): string {
  if (v > 0 && v < 0.005) return '<$0.01';
  return `$${v.toFixed(2)}`;
}

export function formatAge(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

const GLYPH: Record<string, string> = { mod: '⌘', shift: '⇧', alt: '⌥', ctrl: '⌃', enter: '↵', up: '↑', down: '↓', esc: 'Esc', tab: '⇥', plus: '+', backspace: '⌫' };
export function formatShortcut(keys: string): string {
  return keys
    .split('+')
    .map((k) => GLYPH[k] ?? (k.length === 1 ? k.toUpperCase() : k))
    .join('');
}
