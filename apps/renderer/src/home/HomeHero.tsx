import { GLOSSARY } from '#config';
import { ClaudePreflight } from '../claude/ClaudePreflight';
import { GeminiPreflight } from '../gemini/GeminiPreflight';
import { GrokPreflight } from '../grok/GrokPreflight';
import { CursorPreflight } from '../cursor/CursorPreflight';
import { HomeAccounts } from '../accounts/HomeAccounts';

/** The line over the New chat page's centred composer: calm, no product name, no emoji. */
export const NEW_CHAT_TITLE = GLOSSARY.newChatTitle;

export function HomeHero() {
  return (
    <div className="mx-auto flex w-full max-w-chat flex-col items-center gap-1 px-gutter pb-3 text-center">
      {/* ticket 66: quiet; the projects below are the page. */}
      <h1 className="text-base font-medium text-foreground">{NEW_CHAT_TITLE}</h1>
      <p className="text-xs text-muted-foreground">{GLOSSARY.newChatHint}</p>
      {/* ticket 631: no standing "where every key lives" line: the sidebar's Shortcuts button and ⌘/ (Help menu) say it. */}
      <ClaudePreflight />
      <GeminiPreflight />
      {/* ticket 475: Grok and Cursor join the other three; every CLI is one calm notice when something is wrong, nothing when fine. */}
      <GrokPreflight />
      <CursorPreflight />
      <HomeAccounts />
    </div>
  );
}
