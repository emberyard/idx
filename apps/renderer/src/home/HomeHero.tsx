import { ACCOUNT_KIND_INFO, type CliId, GLOSSARY } from '#config';
import { useCallback, useEffect, useState } from 'react';
import { useCliReadiness } from './cliReadinessStore';
import { accountKind } from '../accounts/parts';
import { ClaudePreflight } from '../claude/ClaudePreflight';
import { GeminiPreflight } from '../gemini/GeminiPreflight';
import { GrokPreflight } from '../grok/GrokPreflight';
import { CursorPreflight } from '../cursor/CursorPreflight';
import { HomeAccounts } from '../accounts/HomeAccounts';
import { useIdx } from '../store/context';
import { useReadingWidth } from '../lib/readingWidth';
import { cn } from '../lib/cn';

/** The line over the New chat page's centred composer: calm, no product name, no emoji. */
export const NEW_CHAT_TITLE = GLOSSARY.newChatTitle;

/** The CLIs with a New chat page pre-flight, in the order the one line names them. */
const FOLDABLE = ['claude', 'gemini', 'grok', 'cursor', 'opencode'] as const satisfies readonly CliId[];
type Foldable = (typeof FOLDABLE)[number];

/** The CLI the composer is on: the draft's account (Antigravity runs Gemini chats); Claude when there is no draft account yet. */
function useSelectedCli(): Foldable | undefined {
  return useIdx((s) => {
    const p = s.profiles.find((x) => x.id === s.draft.profileId);
    const agent = p ? ACCOUNT_KIND_INFO[accountKind(p)].agent : 'claude';
    return agent === 'antigravity' ? 'gemini' : agent === 'kimi' ? 'claude' : agent === 'dsh' || agent === 'codex' || agent === 'acp' ? undefined : agent; // Kimi has no pre-flight card here; Codex's comes with its own lane; an added agent has none
  });
}

export function HomeHero() {
  const selected = useSelectedCli();
  // ticket 638 (panels audit F16): a CLI that is not ready shows its full card only when the composer is on it; the others are one line.
  const [problems, setProblems] = useState<Partial<Record<CliId, boolean>>>({});
  const expanded = useCliReadiness((r) => r.showCards);
  const onProblem = useCallback((cli: CliId, problem: boolean) => setProblems((prev) => (!!prev[cli] === problem ? prev : { ...prev, [cli]: problem })), []);
  const folded = (cli: Foldable): boolean => !expanded && cli !== selected;
  const quiet = FOLDABLE.filter((cli) => problems[cli] && folded(cli)).join(',');
  useEffect(() => { useCliReadiness.getState().setNotSetUp(quiet ? (quiet.split(',') as Foldable[]) : []); }, [quiet]);
  useEffect(() => () => useCliReadiness.setState({ showCards: false }), []);
  const fold = (cli: Foldable) => ({ folded: folded(cli), onProblem });
  const readingWidth = useReadingWidth();
  return (
    <div className={cn('mx-auto flex w-full flex-col items-start gap-1 px-gutter pb-3 text-left', readingWidth)}>
      {/* ticket 1162: the visible "New chat" label under the box is gone (the sidebar and the box already say it); the heading stays for screen readers. */}
      <h1 className="sr-only">{NEW_CHAT_TITLE}</h1>
      {/* ticket 631: no standing "where every key lives" line: the sidebar's Shortcuts button and ⌘/ (Help menu) say it. */}
      <ClaudePreflight {...fold('claude')} />
      <GeminiPreflight {...fold('gemini')} />
      {/* ticket 475: Grok and Cursor join the other three; every CLI is one calm notice when something is wrong, nothing when fine. */}
      <GrokPreflight {...fold('grok')} />
      <CursorPreflight {...fold('cursor')} />
      <HomeAccounts />
    </div>
  );
}
