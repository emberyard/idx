/** Shipping workspace packages (relative to apps/desktop) whose production dependencies are listed. */
export const NOTICES_ROOTS = ['.', '../renderer'] as const;
/** Ships as the runtime but is a dev dependency of the desktop app. */
export const NOTICES_EXTRA = ['electron'] as const;
