/**
 * IDX-1764: moving a picture or file from one chat to another. A sent picture, a sent file card and a chip in the message box each have a
 * small menu (right-click, or the ⋯ that shows on hover and focus): Copy, Copy path, Send to another chat…, and for a chip not yet sent
 * Move to another chat…. Choosing a chat puts the file in THAT chat's message box as a chip; nothing is ever sent from here.
 */
export const ATTACH_MOVE = {
  /** How many chats the picker lists at once (newest activity first); typing narrows the whole list. */
  pickerRows: 40,
  /** The one event a window answers to add chips to a chat's draft (detail: `{ key, attachments }`). */
  draftEvent: 'idx:composer-attach-draft',
  copy: {
    moreLabel: (name: string): string => `More for ${name}`,
    copy: 'Copy',
    copyPath: 'Copy path',
    sendTo: 'Send to another chat…',
    moveTo: 'Move to another chat…',
    copied: (name: string): string => `${name} copied`,
    copyFailed: "Couldn't copy it",
    copyMissing: 'The file is not on this Mac any more.',
    copyNotFile: 'Only a file can be copied, not a folder.',
    copyBadPicture: "The picture couldn't be read.",
    copyUnsupported: 'This version of the app cannot copy a file. Update the app.',
    pickerTitle: (name: string): string => `Send ${name} to another chat`,
    moveTitle: (name: string): string => `Move ${name} to another chat`,
    pickerHelp: 'It waits in that chat\'s message box. Nothing is sent.',
    searchLabel: 'Search chats',
    searchPlaceholder: 'Search chats',
    listLabel: 'Chats',
    empty: 'No chat matches.',
    newChat: 'New chat',
    newChatIn: (place: string): string => `New chat in ${place}`,
    newChatHint: 'Starts empty; nothing is created until you send',
    cancel: 'Cancel',
    added: (name: string, chat: string): string => `${name} added to ${chat}`,
    addedDescription: 'It is in that chat\'s message box. Nothing was sent.',
    addedNew: (name: string): string => `${name} added to a new chat`,
    already: (name: string, chat: string): string => `${name} is already in ${chat}'s message box`,
    full: (chat: string): string => `${chat}'s message box is full.`,
    goThere: 'Go there',
    movedFrom: 'It left this message box.',
    fromAgent: (n: number, chat: string): string => `${n === 1 ? 'A file was' : `${n} files were`} added to ${chat}`,
  },
  testIds: { more: 'attachment-more', picker: 'attach-target-picker', newChat: 'attach-target-new', toast: 'attach-added' },
} as const;
