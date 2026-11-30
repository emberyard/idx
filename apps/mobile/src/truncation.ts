import { Settings } from 'react-native';
/**
 * Cut text is a layout fact. The accessibility text keeps the whole string, so it can never show a cut; the line boxes can.
 * `cutText` compares what the layout drew with what the Text was given.
 */
export interface LineBox { text: string; height: number }

export interface Measure {
  /** The string the Text was given. */
  source: string;
  /** The caller's `numberOfLines`, when it set one. */
  numberOfLines?: number | undefined;
  /** The lines the layout produced, from `onTextLayout`. */
  lines: readonly LineBox[];
  /** The height of the Text box, from `onLayout`; the lines must fit in it. */
  boxHeight?: number | undefined;
}

const squash = (s: string): string => s.replace(/\s+/g, '');

/** True when the layout drew less than the whole string. Three independent signals, any one is enough. */
export function cutText(m: Measure): boolean {
  if (m.lines.length === 0 || !m.source.trim()) return false;
  if (m.numberOfLines !== undefined && m.numberOfLines > 0 && m.lines.length > m.numberOfLines) return true;
  if (squash(m.lines.map((l) => l.text).join('')).length < squash(m.source).length) return true;
  const drawn = m.lines.reduce((sum, l) => sum + l.height, 0);
  return m.boxHeight !== undefined && drawn - m.boxHeight > 1;
}

/** The shots build only. The scene server lists the cut strings so `shots.mjs` can fail the picture. */
let cutReporting = true;
/** The scroll measure turns the per-text check off, so its frame times are those of a normal build (which never measures its text). */
export function setCutReporting(on: boolean): void { cutReporting = on; }
export const reportsCutText = (): boolean => process.env.EXPO_PUBLIC_PHONE_SHOTS === '1' && cutReporting;

/**
 * IDX-1343: a layout number for the pictures run (points), e.g. the room between the decision card and the message box. Shots build only;
 * the scene server lists it and `shots.mjs` records it next to the picture (and fails the picture when a rule is broken).
 */
export function reportMeasure(name: string, value: number): void {
  if (process.env.EXPO_PUBLIC_PHONE_SHOTS !== '1') return;
  let port = process.env.EXPO_PUBLIC_SHOT_PORT ?? '8765';
  try { const v: unknown = Settings.get('IDX_SHOT_PORT'); if ((typeof v === 'string' && /^\d+$/.test(v)) || typeof v === 'number') port = String(v); } catch { /* no user defaults */ }
  void fetch(`http://127.0.0.1:${port}/measure?name=${encodeURIComponent(name)}&pt=${Math.round(value * 10) / 10}`).catch(() => undefined);
}

/** Says the text is cut now (`cut`), or whole again after a later layout (`cut: false` takes it off the list). */
export function reportCut(source: string, cut = true): void {
  // The capture run hands its port as a launch argument (read as a user default); the build's port is the fallback.
  let port = process.env.EXPO_PUBLIC_SHOT_PORT ?? '8765';
  try { const v: unknown = Settings.get('IDX_SHOT_PORT'); if ((typeof v === 'string' && /^\d+$/.test(v)) || typeof v === 'number') port = String(v); } catch { /* no user defaults */ }
  void fetch(`http://127.0.0.1:${port}/truncated?text=${encodeURIComponent(source.slice(0, 80))}${cut ? '' : '&cut=0'}`).catch(() => undefined);
}
