import { create } from 'zustand';

/** ticket 1904: a tap elsewhere (Reply in the verdict card, "Ask about this line" in Changes) asks for the message box of a chat with the keyboard up. The box clears it. */
export const useBoxFocus = create<{ id: string | null }>(() => ({ id: null }));
export const focusBox = (id: string): void => useBoxFocus.setState({ id });
