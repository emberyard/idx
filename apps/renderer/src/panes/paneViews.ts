import { createContext, type ReactNode } from 'react';
import type { PanelTab } from '../host/rpc';

/**
 * ticket 1273: what each pane draws, for a project. The window's panel and every chat group build their panes from the same source, so a
 * group's Files or Changes is the same view as the panel's; the chat it serves comes from the group's chat scope.
 */
export type PaneViews = (projectId: string) => Partial<Record<PanelTab, ReactNode>>;
export const PaneViewsContext = createContext<PaneViews | null>(null);
