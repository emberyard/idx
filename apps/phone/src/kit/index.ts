import type { KitImpl } from '@idx/tokens';

/**
 * ticket 1164 (wave 3 kit): the phone web kit's manifest. Empty until lane K4 moves the components here; then it is built from the variant and size tables
 * the components themselves use, and `kitContract.test.tsx` compares it with `KIT` for the `phone-web` surface (`expectedImpl('phone-web')` in @idx/tokens).
 * `kitGuard.test.ts` (next to this file) holds the count of hand-built controls and class-string components that still live outside this folder.
 */
export const KIT_IMPL: KitImpl = {};
