import { ClaudePreflight } from '../claude/ClaudePreflight';
import { GeminiPreflight } from '../gemini/GeminiPreflight';

/** The line over Home's centred composer: calm, no product name, no emoji. */
export const HOME_TITLE = 'What are we building?';

export function HomeHero() {
  return (
    <div className="mx-auto flex w-full max-w-chat flex-col items-center gap-1 px-gutter pb-5 text-center">
      <h1 className="text-xl font-semibold text-foreground">{HOME_TITLE}</h1>
      <p className="text-sm text-muted-foreground">A new chat starts in a throwaway sandbox.</p>
      <ClaudePreflight />
      <GeminiPreflight />
    </div>
  );
}
