import { create } from 'zustand';

/**
 * Which chat the toast stack belongs to. IdxProvider writes it. Toast reads it.
 * Toast must not import the store: the store imports toast, and that cycle leaves the kit variant list unset.
 */
export const useToastSession = create<{ present: boolean; id: string | null }>(() => ({ present: false, id: null }));
