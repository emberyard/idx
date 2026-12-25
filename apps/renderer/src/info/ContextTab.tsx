import { CHAT_INFO, CONTEXT_MAP } from '#config';
import { CircleAlert, RefreshCw } from 'lucide-react';
import { useMemo } from 'react';
import { contextUpdating, latestContext } from '../chat/timeline';
import { cn } from '../lib/cn';
import { formatTokens } from '../lib/format';
import { contextLevel } from '@idx/protocol/limit-view';
import { useIdx, useIdxStore } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { contextFillTone, contextTextTone, IconButton, Loader, Button, Tooltip, Truncate } from '../ui';
import { contextBuckets, contextView, estimatedContext, projectRelative } from './infoModel';
import { homeShort } from './paths';
import { BUCKET_TONE, Note, useCapped, useChatCli, useContextMap } from './shared';

type Slice = 'mcp' | 'rules' | 'agents' | 'skills';
const KIND_OF: Readonly<Record<Slice, string>> = { mcp: 'server', rules: 'memory', agents: 'agent', skills: 'skill' };

interface ItemRowData { key: string; name: string; hover: string | undefined; kind: string; tokens: number }

/** A name that is a path reads as its file name with the folder as quiet hover text; inside the project it reads from the project folder. Never a whole home path. */
function plainItem(name: string, root: string): { name: string; hover: string | undefined } {
  if (!/^(?:\/|~)/.test(name)) return { name, hover: undefined };
  const rel = projectRelative(name, root);
  if (rel !== name) return { name: rel, hover: undefined };
  const at = name.lastIndexOf('/');
  return { name: name.slice(at + 1) || name, hover: CHAT_INFO.contextTab.quietFolder(homeShort(name.slice(0, Math.max(at, 1)))) };
}

/** How full the window is, ONE list of what fills it by kind (biggest first, with bars), then the items that fill it as one sorted list. */
function ContextWindow({ sessionId }: { sessionId: string }) {
  const { key, name } = useChatCli(sessionId);
  const level = key ? CONTEXT_MAP.cli[key]?.level ?? 'none' : 'none';
  const total = useIdx((s) => latestContext(s.messages[sessionId] ?? EMPTY_MESSAGES));
  const updating = useIdx((s) => contextUpdating(s.messages[sessionId] ?? EMPTY_MESSAGES));
  const root = useIdx((s) => { const pid = s.sessions[sessionId]?.projectId; return pid ? s.projects[pid]?.path ?? '' : ''; });
  // Read again after every new reading from a reply. While the figure is updating after a compaction, the live breakdown is not shown either.
  const { map: liveMap, error, reading, reload } = useContextMap(sessionId, level === 'breakdown', total);
  const map = updating ? null : liveMap;
  const store = useIdxStore();
  const view = useMemo(() => {
    const reported = contextView(map, total, level);
    return estimatedContext(reported, store.getState().messages[sessionId] ?? EMPTY_MESSAGES) ?? reported;
  }, [map, total, level, store, sessionId]);
  const buckets = useMemo(() => contextBuckets(view).filter((b) => b.id !== 'free').sort((a, b) => b.tokens - a.tokens), [view]);
  const free = useMemo(() => contextBuckets(view).find((b) => b.id === 'free'), [view]);
  const items = useMemo<ItemRowData[]>(() => view.groups.flatMap((g) => g.items.map((it, i): ItemRowData => ({ key: `${g.slice}:${it.name}:${i}`, ...plainItem(it.name, root), kind: CHAT_INFO.contextTab.kinds[KIND_OF[g.slice as Slice]] ?? g.label, tokens: it.tokens }))).sort((a, b) => b.tokens - a.tokens), [view, root]);
  const unlisted = view.groups.reduce((n, g) => n + Math.max(0, g.count - g.items.length), 0);
  const capped = useCapped(items);
  const known = view.usedShare !== undefined && view.used !== undefined && view.max !== undefined;
  const step = contextLevel(known ? view.usedPercent ?? (view.used! / view.max!) * 100 : undefined);
  const alarm = step.level === 'near' || step.level === 'full';
  if (!known) return <p data-testid="info-context-empty" className="py-1 type-meta text-subtle-foreground">{level === 'none' ? CHAT_INFO.context.notReported(name) : updating ? CHAT_INFO.context.updating : CHAT_INFO.context.noReadingYet}</p>;
  const C = CHAT_INFO.contextTab;
  return (
    <div data-testid="info-context" data-level={view.level} className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p data-context-window-used className={cn('type-meta min-w-0 flex-1', alarm ? cn('font-medium', contextTextTone(step.level)) : 'text-muted-foreground')}>{C.windowUsed(view.usedShare!)}</p>
        <span className="flex items-center gap-1">
          <span data-context-window className="whitespace-nowrap font-mono text-caption tabular-nums text-muted-foreground">{CHAT_INFO.context.ofWindow(formatTokens(view.used!), formatTokens(view.max!))}</span>
          {level === 'breakdown' ? <Tooltip label={CHAT_INFO.context.refresh}><IconButton label={CHAT_INFO.context.refresh} size="xs" variant="quiet" disabled={reading} onClick={reload}>{reading ? <Loader /> : <RefreshCw />}</IconButton></Tooltip> : null}
        </span>
      </div>
      {buckets.length === 0 ? (
        // An agent that reports only a total (or no breakdown yet): one bar for the whole window.
        <span role="img" aria-label={`${CONTEXT_MAP.barLabel}: ${view.usedShare!}${step.word ? `, ${step.word}` : ''}`} data-context-level={step.level} className="flex h-1 w-full overflow-hidden rounded-full bg-overlay-hover">
          <span data-bucket="used" className={cn('h-full rounded-full', alarm ? contextFillTone(step.level) : 'bg-foreground/70')} style={{ width: `${Math.min(100, view.usedPercent ?? 0)}%` }} />
        </span>
      ) : null}
      {step.word ? <p data-context-step={step.level} className={cn('type-caption font-medium', contextTextTone(step.level))}>{step.word}</p> : null}
      {view.level === 'estimate' ? <p data-context-estimate className="type-meta text-subtle-foreground">{CHAT_INFO.context.estimate}</p> : null}
      {error ? <p role="alert" className="text-sm text-danger-text"><CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{error}</p> : null}
      {buckets.length > 0 ? (
        <ul aria-label={CONTEXT_MAP.title} className="flex flex-col gap-2.5">
          {buckets.map((b) => (
            <li key={b.id} data-bucket-row={b.id} className="flex min-w-0 flex-col gap-1">
              <span className="flex min-w-0 items-baseline justify-between gap-3 type-meta tabular-nums">
                <Truncate text={b.label} className="min-w-0 text-foreground" />
                <span className="shrink-0 text-muted-foreground">{formatTokens(b.tokens)} {'·'} {CHAT_INFO.context.used(b.share)}</span>
              </span>
              <span role="img" aria-label={`${b.label}: ${CHAT_INFO.context.used(b.share)}`} className="flex h-1 w-full overflow-hidden rounded-full bg-overlay-hover">
                <span data-bucket={b.id} className={cn('h-full rounded-full', alarm ? contextFillTone(step.level) : BUCKET_TONE[b.id])} style={{ width: `${Math.max(b.percent, 0.5)}%` }} />
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {items.length > 0 ? (
        <section aria-label={C.fills} data-context-items className="flex flex-col">
          <div role="heading" aria-level={3} className="mb-1 type-caption text-muted-foreground">{C.fills}</div>
          <ul className="flex flex-col">
            {capped.shown.map((it) => (
              <li key={it.key} data-context-item={it.name} className="flex h-7 min-w-0 items-center gap-2 text-sm">
                <Truncate text={it.name} full={it.hover ? `${it.name} · ${it.hover}` : undefined} className="min-w-0 text-foreground" />
                <span data-context-item-kind className="shrink-0 type-caption text-subtle-foreground">{it.kind}</span>
                <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">{formatTokens(it.tokens)}</span>
              </li>
            ))}
          </ul>
          {capped.hidden > 0 ? <div><Button size="sm" variant="quiet" data-context-show-all aria-expanded={capped.all} onClick={capped.toggle}>{capped.all ? CHAT_INFO.tabs.showLess : CHAT_INFO.tabs.showAll(items.length)}</Button></div> : null}
          {unlisted > 0 ? <p className="py-1 type-meta text-subtle-foreground">{CHAT_INFO.context.more(unlisted)}</p> : null}
        </section>
      ) : null}
      {free ? <p data-context-free className="type-meta tabular-nums text-muted-foreground">{C.free(formatTokens(free.tokens))}</p> : view.level === 'total' ? <Note>{CHAT_INFO.context.totalOnly(name)}</Note> : view.level === 'waiting' ? <Note>{CHAT_INFO.context.waiting}</Note> : null}
    </div>
  );
}

/** ticket 2006: nothing for the Context tab to show: no reply has reported a reading yet. */
export function useContextEmpty(sessionId: string): boolean {
  return useIdx((s) => latestContext(s.messages[sessionId] ?? EMPTY_MESSAGES) === undefined && !contextUpdating(s.messages[sessionId] ?? EMPTY_MESSAGES));
}

/** What fills the window. */
export function ContextTab({ sessionId }: { sessionId: string }) {
  return <ContextWindow sessionId={sessionId} />;
}
