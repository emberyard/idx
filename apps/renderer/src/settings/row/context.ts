import { createContext } from 'react';

/** true when the page is narrower than `LAYOUT.settingsSplitMinWidth`: rows stack (the control under its label). */
export const StackContext = createContext(false);
