import { create } from 'zustand';

/** Ticket 798: the usage panel is one place. The bottom bar and the chat-title meter open the same one. */
interface UsagePanel { open: boolean }
export const useUsagePanel = create<UsagePanel>(() => ({ open: false }));
export const setUsagePanelOpen = (open: boolean): void => { useUsagePanel.setState({ open }); };
