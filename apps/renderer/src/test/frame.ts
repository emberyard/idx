import { act } from '@testing-library/react';

/** Lets one animation frame run (work the app defers to requestAnimationFrame, e.g. pinning to the bottom). */
export const nextFrame = (): Promise<void> => act(() => new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()); }));
