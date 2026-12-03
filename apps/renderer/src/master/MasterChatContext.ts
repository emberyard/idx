import { createContext, useContext } from 'react';

/** True inside the transcript of a master chat: chat links there draw as the chip with the chat's live state (master/MasterChip.tsx). */
export const MasterChatContext = createContext(false);
export const useInMasterChat = (): boolean => useContext(MasterChatContext);
