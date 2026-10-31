export const IDS: { claude: string; gemini: string; grok: string; cursor: string; cursorNoTranscript: string; agy: string; agyOtherFolder: string };
export const WORDS: { claude: string; gemini: string; grok: string; cursor: string; agy: string };
export function claudeDirName(cwd: string): string;
export function cursorSlug(cwd: string): string;
export function writeOutsideFixture(home: string, cwd: string, base?: number): { ids: typeof IDS; words: typeof WORDS };
