export const IDS: { claude: string; gemini: string; grok: string; cursor: string; cursorNoTranscript: string; agy: string; agyOtherFolder: string };
export const WORDS: { claude: string; gemini: string; grok: string; cursor: string; agy: string };
export function claudeDirName(cwd: string): string;
export function cursorSlug(cwd: string): string;
export function writeOutsideFixture(home: string, cwd: string, base?: number): { ids: typeof IDS; words: typeof WORDS };
export const MAC_IDS: { claude: string; claudeHeld: string; gemini: string; codex: string; grok: string; cursor: string };
export function writeMacUsageFixture(home: string, cwd: string, base?: number): { ids: typeof MAC_IDS; base: number };
export function writeEverywhereFixture(home: string, folders: Array<{ path: string; chats: Array<{ cli: 'claude' | 'codex' | 'gemini' | 'grok' | 'cursor' | 'kimi' | 'opencode'; title: string; ageH: number }> }>, base?: number): void;
