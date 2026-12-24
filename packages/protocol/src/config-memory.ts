/**
 * One memory for every agent. Words, caps and the file the app keeps in its own data folder.
 * Browser-safe: no node built-ins. The host reads and writes; this file only names the rules.
 */

export const MEMORY_AGENTS = ['claude', 'gemini', 'grok', 'cursor', 'kimi', 'codex', 'opencode', 'dsh'] as const;
export type MemoryAgent = (typeof MEMORY_AGENTS)[number];

export const APP_MEMORY = {
  /** Folder under the app data directory. One JSON file, replaced by a rename. */
  dir: 'memory',
  file: 'store.json',
  /** A note is plain text. Longer than this is cut. */
  textMax: 2000,
  /** Notes kept in the file. Past this, a save is refused in plain words. */
  itemMax: 2000,
  /** Notes put into one chat. The rest stay on the Memory page. */
  prefaceItemMax: 40,
  /** Characters of an instruction file copied into a preface. */
  instructionChars: 6000,
  /** A file larger than this is named, not copied. */
  maxFileBytes: 262144,
  /** How many of an agent's own memory files are listed. */
  importMax: 24,
  /** Characters shown of a file before it is copied. */
  excerptChars: 280,
  suggestMax: 4,
  suggestMin: 12,
  /** Pending suggestions kept per chat. */
  pendingMax: 8,
  agents: MEMORY_AGENTS,
  agentName: {
    claude: 'Claude',
    gemini: 'Gemini',
    grok: 'Grok',
    cursor: 'Cursor',
    kimi: 'Kimi',
    codex: 'Codex',
    opencode: 'OpenCode',
    dsh: 'DeepSeek',
  } as Record<MemoryAgent, string>,
  /**
   * Instruction files, first existing wins for a copied preface. Paths are relative to the home folder (you) or the project folder.
   * Claude loads the person's CLAUDE.md and the project's CLAUDE.md itself. Grok loads the project's CLAUDE.md and AGENTS.md itself.
   * Everyone else is handed a capped copy, because writing a pointer into the project still needs the person's Apply.
   */
  files: {
    you: ['.claude/CLAUDE.md'] as readonly string[],
    project: ['CLAUDE.md', '.claude/CLAUDE.md', 'AGENTS.md'] as readonly string[],
  },
  /** Extra files an agent already keeps, listed read-only so they can be copied in. Never written. */
  owned: {
    project: ['GEMINI.md', '.gemini/GEMINI.md'] as readonly string[],
    rules: ['.claude/rules', '.cursor/rules', '.grok/rules'] as readonly string[],
  },
  /** Agents that load instruction files themselves, so the preface names the path and does not paste the file. */
  native: {
    claude: { you: true, project: true },
    grok: { you: false, project: true },
  } as Record<string, { you: boolean; project: boolean }>,
  /** Obvious secret shapes. The matched text is replaced; it is never stored. */
  secretPatterns: [
    { id: 'private-key', label: 'a private key', re: '-----BEGIN [A-Z ]*PRIVATE KEY-----' },
    { id: 'aws-key', label: 'an AWS access key', re: '\\b(?:AKIA|ASIA)[0-9A-Z]{16}\\b' },
    { id: 'api-key', label: 'an API key', re: '\\b(?:sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,})\\b' },
    { id: 'assigned-secret', label: 'a password or token', re: '\\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\\b\\s*[:=]\\s*["\']?[A-Za-z0-9/+_.=-]{12,}' },
  ] as readonly { id: string; label: string; re: string }[],
  scope: { you: 'You', project: 'This project' },
  copy: {
    pageTitle: 'Memory',
    loadFailed: "Memory didn't load",
    tryAgain: 'Try again',
    pageIntro: 'Notes the app keeps on this Mac and gives to every agent. Nothing is saved unless you ask.',
    youHelp: 'Given to every project.',
    projectHelp: 'Given only in this project.',
    search: 'Search notes',
    empty: 'Nothing saved yet. Use Remember this on a message, or save a suggestion at the end of a chat.',
    emptyTitle: 'Nothing saved yet',
    emptyHint: 'Use Remember this on a message, or save a suggestion at the end of a chat.',
    emptySearch: 'No note matches',
    noProject: 'Open a project to see its memory.',
    remember: 'Remember this',
    rememberTitle: 'Remember this',
    rememberHelp: 'Saved as plain text. A key or password is masked and is not stored.',
    save: 'Save',
    cancel: 'Cancel',
    saved: 'Saved to memory',
    secretRefused: 'This looks like a secret, so it was not saved.',
    tooLong: 'That note is too long.',
    full: 'Memory is full. Delete a note first.',
    edit: 'Edit',
    done: 'Done',
    delete: 'Delete',
    deleteAsk: 'Delete this note?',
    on: 'On',
    off: 'Off',
    source: 'From',
    noSource: 'Added on the Memory page',
    everyAgent: 'Every agent',
    someAgents: (names: string): string => `Only ${names}`,
    noAgents: 'No agent receives this',
    agents: 'Which agents receive this',
    agentsHelp: 'Off for an agent means a new chat with that agent is not given this note.',
    givenTitle: 'What this chat was given',
    givenEmpty: 'Nothing saved was given to this chat.',
    givenPending: 'This chat has not started yet. Notes are given when it starts.',
    givenSystem: 'Given in the system prompt when the chat started.',
    givenPreface: 'Given once, ahead of the first message.',
    givenNone: 'This chat cannot take notes.',
    givenUnread: 'Notes could not be read for this chat. The chat still started.',
    openPage: 'Open Memory',
    toRemember: (n: number): string => (n === 1 ? '1 thing to remember' : `${n} things to remember`),
    suggestionsHelp: 'Found in this chat. Nothing is saved until you say so.',
    accept: 'Save',
    reject: 'Skip',
    acceptAll: 'Save all',
    rejectAll: 'Skip all',
    instructions: 'Instruction files',
    instructionsHelp: 'Read from the project. An agent that loads a file itself is not given a second copy.',
    decisions: 'Decisions',
    decisionsEmpty: 'No decision saved. A line that says “we decided” or “decision” can be saved from the end of a chat.',
    outputs: 'What chats last said',
    outputsEmpty: 'No chat in this project has said anything yet.',
    pastChats: 'Past chats',
    pastEmpty: 'No chats in this project yet.',
    imports: 'Files the agents already keep',
    importsHelp: 'Read only. Copy into memory makes a note here. The file itself is not changed.',
    importsEmpty: 'No memory files found for the agents on this Mac',
    copyIn: 'Copy into memory',
    copied: 'Copied into memory',
    addNote: 'Add a note',
    maskedPreview: 'Saved like this',
    givenNotes: 'Notes included',
    unreadable: 'Could not read this file.',
    tooLarge: 'Too large to include. The file is left where it is.',
    loadedByAgent: 'This agent loads this file itself.',
    fileBroken: 'The memory file could not be read. Nothing was changed and nothing was deleted.',
    unavailable: 'Memory is not available in this window.',
    failed: 'Could not update memory. Try again.',
  },
  preface: {
    notesHeader: 'Notes saved in the app (follow them unless the person says otherwise):',
    loadedHeader: 'Instruction files this agent loads itself:',
    copiedHeader: 'Instruction files this agent does not load itself (a capped copy):',
    problemHeader: 'Instruction files that could not be included:',
    tooLarge: 'too large to include',
    unreadable: 'could not be read',
    more: (n: number): string => `${n} more notes are on the Memory page.`,
  },
} as const;
