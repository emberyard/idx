/** Where the Files tree keeps which folders are open, per project (its own small file so a chat link can open a folder without loading the tree). */
export const filesFoldScope = (projectId: string): string => `files:${projectId}`;
