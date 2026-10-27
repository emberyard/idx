import { tidyMenu } from '../ui/menuModel';

/**
 * ticket 632: the chat menu lists only what can work for this chat right now (rows the CLI or the chat's state cannot do are left out),
 * and separators never double up or dangle. ticket 639: the same pass now serves every action menu (`ui/menuModel.ts`).
 */
export const tidyChatMenu = tidyMenu;
