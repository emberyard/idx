export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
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
