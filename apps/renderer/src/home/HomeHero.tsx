import { ACCOUNT_KIND_INFO, type CliId, GLOSSARY, SEND_HOLD } from '#config';
import { useCallback, useEffect, useState } from 'react';
import { useCliReadiness } from './cliReadinessStore';
import { accountKind } from '../accounts/parts';
import { ClaudePreflight } from '../claude/ClaudePreflight';
import { GeminiPreflight } from '../gemini/GeminiPreflight';
import { GrokPreflight } from '../grok/GrokPreflight';
import { CursorPreflight } from '../cursor/CursorPreflight';
import { HomeAccounts } from '../accounts/HomeAccounts';
import { useIdx, useIdxStore } from '../store/context';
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

/**
 * ticket 1436: the CLI whose notice may hold the first send. The pre-flight checks the CLI with your own setup (the default sign-in), so only
 * a draft on that account is held: another account of the same CLI has its own sign-in, and Kimi (shown with Claude's card) is its own CLI.
 */
function useHoldableCli(): Foldable | undefined {
  return useIdx((s) => {
    const p = s.profiles.find((x) => x.id === s.draft.profileId);
    const kind = p ? accountKind(p) : 'claude-default';
    const agent = ACCOUNT_KIND_INFO[kind].agent;
    if (kind !== `${agent}-default` || !(FOLDABLE as readonly string[]).includes(agent)) return undefined;
    return agent as Foldable;
  });
}

/** ticket 1435: `inProject` = a project's New chat (Open a folder lands here): the notices without the accounts strip. */
export function HomeHero({ inProject = false }: { inProject?: boolean } = {}) {
  const selected = useSelectedCli();
  // ticket 638 (panels audit F16): a CLI that is not ready shows its full card only when the composer is on it; the others are one line.
  const [problems, setProblems] = useState<Partial<Record<CliId, boolean>>>({});
  const expanded = useCliReadiness((r) => r.showCards);
  const onProblem = useCallback((cli: CliId, problem: boolean) => setProblems((prev) => (!!prev[cli] === problem ? prev : { ...prev, [cli]: problem })), []);
  const folded = (cli: Foldable): boolean => !expanded && cli !== selected;
  const quiet = FOLDABLE.filter((cli) => problems[cli] && folded(cli)).join(',');
  useEffect(() => { useCliReadiness.getState().setNotSetUp(quiet ? (quiet.split(',') as Foldable[]) : []); }, [quiet]);
  useEffect(() => () => useCliReadiness.setState({ showCards: false }), []);
  // ticket 1436: the CLI the box is on, when its notice says it is not set up: the composer holds the first send and points here.
  const holdable = useHoldableCli();
  const blocked = holdable && problems[holdable] ? holdable : null;
  const held = useCliReadiness((r) => r.held);
  useEffect(() => { useCliReadiness.setState({ blocked }); }, [blocked]);
  // ticket 1917: signing in happens in the browser: coming back to the window looks again, so the notice and the hold go away by themselves.
  const store = useIdxStore();
  const anyProblem = Object.values(problems).some(Boolean);
  useEffect(() => {
    if (!anyProblem) return undefined;
    const again = () => store.setState((s) => ({ claudeCheckNonce: s.claudeCheckNonce + 1 }));
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [anyProblem, store]);
  useEffect(() => () => useCliReadiness.setState({ blocked: null, held: false }), []);
  const fold = (cli: Foldable) => ({ folded: folded(cli), onProblem });
  const readingWidth = useReadingWidth();
  return (
    <div data-preflights data-flip-deep data-blocked={blocked ?? undefined} className={cn('mx-auto flex w-full flex-col items-start gap-1 rounded-lg px-gutter pb-3 text-left [&:not(:has(>:not(.sr-only)))]:pb-0 data-[attention]:ring-2 data-[attention]:ring-attn', readingWidth)}>
      {/* ticket 1162: the visible "New chat" label under the box is gone (the sidebar and the box already say it); the heading stays for screen readers. */}
      {inProject ? null : <h1 className="sr-only">{NEW_CHAT_TITLE}</h1>}
      {/* ticket 631: no standing "where every key lives" line: the sidebar's Shortcuts button and ⌘/ (Help menu) say it. */}
      <ClaudePreflight {...fold('claude')} />
      <GeminiPreflight {...fold('gemini')} />
      {/* ticket 475: Grok and Cursor join the other three; every CLI is one calm notice when something is wrong, nothing when fine. */}
      <GrokPreflight {...fold('grok')} />
      <CursorPreflight {...fold('cursor')} />
      {blocked && held ? <p role="status" data-send-held className="type-meta text-muted-foreground">{SEND_HOLD.copy.held}</p> : null}
      {inProject ? null : <HomeAccounts />}
    </div>
  );
}
