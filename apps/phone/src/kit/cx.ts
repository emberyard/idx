/** Joins class names, skipping the empty ones. The kit's only helper. */
export const cx = (...parts: ReadonlyArray<string | false | null | undefined>): string => parts.filter(Boolean).join(' ');
