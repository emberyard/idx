import { keysFor, SHORTCUT_LEARNING } from '#config';
import { formatShortcut } from '../lib/format';
import { ClaudePreflight } from '../claude/ClaudePreflight';
import { GeminiPreflight } from '../gemini/GeminiPreflight';
import { HomeAccounts } from '../accounts/HomeAccounts';

/** The line over Home's centred composer: calm, no product name, no emoji. */
export const HOME_TITLE = 'Ask something quick';

export function HomeHero() {
  return (
    <div className="mx-auto flex w-full max-w-chat flex-col items-center gap-1 px-gutter pb-3 text-center">
      {/* ticket 66: quiet; the projects below are the page. */}
      <h1 className="text-base font-medium text-foreground">{HOME_TITLE}</h1>
      <p className="text-xs text-muted-foreground">A quick chat needs no project. Keep it as one any time.</p>
      {/* ticket 183: say once, quietly, where every key lives. */}
      <p data-testid="shortcuts-pointer" className="text-xs text-subtle-foreground">{SHORTCUT_LEARNING.copy.homePointer(formatShortcut(keysFor('shortcuts.guide')))}</p>
      <ClaudePreflight />
      <GeminiPreflight />
      <HomeAccounts />
    </div>
  );
}
