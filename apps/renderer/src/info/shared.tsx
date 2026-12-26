import { AGENT_CHOICE_LABEL, CHAT_INFO, CONTEXT_MAP } from '#config';
import { type ReactNode, useEffect, useState } from 'react';
import type { ContextMap } from '../host/rpc';
import { errorMessage } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { agentOfSession } from '../ui/CliMark';

/** Pieces the tabs of the chat column share. No fold in here: the column has none. */

export type CliKey = keyof typeof CONTEXT_MAP.cli;

export function useChatCli(sessionId: string): { key: CliKey | null; name: string } {
  const session = useIdx((s) => s.sessions[sessionId]);
  const profiles = useIdx((s) => s.profiles);
  if (!session || session.kind === 'shell') return { key: null, name: '' };
  const key = (agentOfSession(session, profiles) ?? session.kind) as CliKey;
  return { key, name: AGENT_CHOICE_LABEL[key] ?? key };
}

/** ticket 2034: one part of a tab: its name and, at the end, its one action, over a hairline. */
export const Section = ({ title, action, ...rest }: { title: ReactNode; action?: ReactNode } & Record<`data-${string}`, string | undefined>) => (
  <div {...rest} role="heading" aria-level={3} className="mt-3 flex min-h-8 shrink-0 items-center gap-2 border-b border-separator type-meta font-semibold text-foreground first:mt-0">
    <span className="min-w-0 flex-1 tabular-nums">{title}</span>
    {action}
  </div>
);

export const Note = ({ children, ...rest }: { children: ReactNode } & Record<`data-${string}`, string | undefined>) => <p {...rest} className="py-1 text-sm text-muted-foreground">{children}</p>;

/** The agent refused (a blocked limit), as opposed to a notice that the limit is near. An older notice with no status counts by its tone. */
export const limitIsReached = (n: { limitStatus?: string | undefined; tone?: string | undefined }): boolean => (n.limitStatus !== undefined ? n.limitStatus === 'rejected' : n.tone === 'error');

export const BUCKET_TONE: Readonly<Record<string, string>> = { yours: 'bg-context-messages', replies: 'bg-chart-2', results: 'bg-context-tools', messages: 'bg-context-messages', memory: 'bg-context-memory', servers: 'bg-context-servers', tools: 'bg-context-tools', other: 'bg-context-other', free: 'bg-overlay-hover' };

/** The CLI's own breakdown of the window, read again after each new reading from a reply. */
export function useContextMap(sessionId: string, wanted: boolean, after: unknown): { map: ContextMap | null; error: string | null; reading: boolean; reload: () => void } {
  const client = useClient();
  const [map, setMap] = useState<ContextMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!wanted) return undefined;
    let live = true;
    setReading(true);
    client.call('session.contextMap', { sessionId }).then(
      (r) => { if (live) { setMap(r); setError(null); setReading(false); } },
      (e) => { if (live) { setError(`${CHAT_INFO.context.failed} ${errorMessage(e)}`.trim()); setReading(false); } },
    );
    return () => { live = false; };
  }, [client, sessionId, wanted, after, n]);
  // ticket 2017: Try again takes the old error away at once, so the button is seen to work even when it fails the same way.
  return { map, error, reading, reload: () => { setError(null); setReading(true); setN((x) => x + 1); } };
}

/** A list capped at `CHAT_INFO.tabs.listMax` rows with at most ONE "Show all (N)" link for the tail. */
export function useCapped<T>(rows: readonly T[], cap: number = CHAT_INFO.tabs.listMax): { shown: readonly T[]; all: boolean; toggle: () => void; hidden: number } {
  const [all, setAll] = useState(false);
  return { shown: all ? rows : rows.slice(0, cap), all, toggle: () => setAll((a) => !a), hidden: Math.max(0, rows.length - cap) };
}
