import { ACCOUNT_KIND_INFO, AGENT_CHOICE_LABEL, CLI_READINESS, type CliId, GLOSSARY } from '#config';
import { useCallback, useState } from 'react';
import { accountKind } from '../accounts/parts';
import { ClaudePreflight } from '../claude/ClaudePreflight';
import { GeminiPreflight } from '../gemini/GeminiPreflight';
import { GrokPreflight } from '../grok/GrokPreflight';
import { CursorPreflight } from '../cursor/CursorPreflight';
import { HomeAccounts } from '../accounts/HomeAccounts';
import { useIdx } from '../store/context';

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
    return agent === 'antigravity' ? 'gemini' : agent === 'kimi' ? 'claude' : agent === 'dsh' ? undefined : agent; // Kimi has no pre-flight card here
  });
}

export function HomeHero() {
  const selected = useSelectedCli();
  // ticket 638 (panels audit F16): a CLI that is not ready shows its full card only when the composer is on it; the others are one line.
  const [problems, setProblems] = useState<Partial<Record<CliId, boolean>>>({});
  const [expanded, setExpanded] = useState(false);
  const onProblem = useCallback((cli: CliId, problem: boolean) => setProblems((prev) => (!!prev[cli] === problem ? prev : { ...prev, [cli]: problem })), []);
  const folded = (cli: Foldable): boolean => !expanded && cli !== selected;
  const quiet = FOLDABLE.filter((cli) => problems[cli] && folded(cli));
  const fold = (cli: Foldable) => ({ folded: folded(cli), onProblem });
  return (
    <div className="mx-auto flex w-full max-w-chat flex-col items-center gap-1 px-gutter pb-3 text-center">
      {/* ticket 66: quiet; the projects below are the page. ticket 926: the same title style as "Start a chat" (it was body size, no hierarchy at 4K). */}
      <h1 className="text-xl font-semibold text-foreground">{NEW_CHAT_TITLE}</h1>
      <p className="text-sm text-muted-foreground">{GLOSSARY.newChatHint}</p>
      {/* ticket 631: no standing "where every key lives" line: the sidebar's Shortcuts button and ⌘/ (Help menu) say it. */}
      <ClaudePreflight {...fold('claude')} />
      <GeminiPreflight {...fold('gemini')} />
      {/* ticket 475: Grok and Cursor join the other three; every CLI is one calm notice when something is wrong, nothing when fine. */}
      <GrokPreflight {...fold('grok')} />
      <CursorPreflight {...fold('cursor')} />
      {quiet.length > 0 ? (
        <p data-testid="cli-not-set-up" className="mt-2 flex flex-wrap items-center justify-center gap-x-1.5 text-xs text-muted-foreground">
          <span>{CLI_READINESS.notSetUp(quiet.map((cli) => AGENT_CHOICE_LABEL[cli]).join(', '))}</span>
          <span aria-hidden>·</span>
          <button type="button" data-action="cli-set-up" onClick={() => setExpanded(true)}
            className="inline-flex h-control-xs items-center rounded-sm px-1 text-foreground underline decoration-muted-foreground/50 underline-offset-2 transition-quick hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{CLI_READINESS.setUp}</button>
        </p>
      ) : null}
      <HomeAccounts />
    </div>
  );
}
