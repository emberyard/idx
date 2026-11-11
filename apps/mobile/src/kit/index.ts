import type { KitImpl } from '@idx/tokens';

/**
 * ticket 1164 (wave 3 kit): the native kit's manifest. Empty until lane K5 splits `src/ui.tsx` into this folder; then it is built from the variant and size
 * tables the components themselves use, and `test/kitContract.test.tsx` compares it with `KIT` for the `native` surface (`expectedImpl('native')` in @idx/tokens).
 * `test/kitGuard.test.ts` holds the count of hand-built primitives and legacy theme aliases that still live outside this folder.
 */
export const KIT_IMPL: KitImpl = {};
