import { create } from 'zustand';

/**
 * ticket 1552 (design options, not shipped): which Background work design shows. `off` is the block as it is today; `A` is one thread line with the
 * list in Details; `B` is A plus a thin strip of the running items under the line. This is a local constant for the pictures, never a setting and
 * never a Labs switch: the owner picks, then the losing path is deleted. A live harness (or a unit test) may call `window.__idxBgCalm('A' | 'B' | 'off')`.
 */
export type BgCalmMode = 'off' | 'A' | 'B';
export const BG_CALM_DEFAULT: BgCalmMode = 'off';

const valid = (v: unknown): v is BgCalmMode => v === 'off' || v === 'A' || v === 'B';

export const useBgCalm = create<{ mode: BgCalmMode; set(mode: BgCalmMode): void }>((set) => ({ mode: BG_CALM_DEFAULT, set: (mode) => set({ mode }) }));

if (typeof window !== 'undefined') {
  (window as unknown as { __idxBgCalm?: (m: unknown) => void }).__idxBgCalm = (m) => { if (valid(m)) useBgCalm.getState().set(m); };
}
