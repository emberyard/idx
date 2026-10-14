import { PROJECT_ACCENT } from '#config';

/** FNV-1a: tiny, stable across runs and machines (a project keeps its colour for ever). */
function hash(s: string): number {
  let h: number = PROJECT_ACCENT.hashSeed;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, PROJECT_ACCENT.hashPrime) >>> 0; }
  return h;
}

/** 1-based accent slot of a project, from its id alone. */
export const accentSlot = (projectId: string): number => (hash(projectId) % PROJECT_ACCENT.count) + 1;

/** CSS colour of a project's accent (a calm design token, never purple). */
export const projectAccent = (projectId: string): string => `var(--idx-project-${accentSlot(projectId)})`;
