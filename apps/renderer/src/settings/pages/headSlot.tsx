import { createContext, type ReactNode, useContext } from 'react';
import { createPortal } from 'react-dom';

/** The element in a Settings page head, left of the page ⋯ menu, where a page puts its own buttons (Accounts & CLIs: Detect all, Add account; Diagnostics: Refresh). */
export const HeadSlotContext = createContext<HTMLElement | null>(null);

/** Buttons for the page head. Renders nothing until the head has mounted (the first paint of the page has no slot yet). */
export function PageActions({ children }: { children: ReactNode }) {
  const slot = useContext(HeadSlotContext);
  return slot ? createPortal(children, slot) : null;
}
