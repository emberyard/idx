import { AGENT_PRESENCE, ANTIGRAVITY, CLI_PATH, CLI_READINESS, FIRST_RUN, LAST_USED, SETTING_HOMES, SETTINGS_NAV, WORDS, type AgentChoice } from '#config';
import { copyText } from '../lib/clipboard';
import { brandIconForAgent } from '@idx/protocol/brand-icons';
import { START_FAILURE } from '@idx/protocol/config-start-failure';
import { Ellipsis } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { resetCliMemory } from '../composer/cliMemory';
import { agentOf } from '../store/modes';
import { Button, DropdownMenu, IconButton, type MenuEntry, Truncate } from '../ui';
import { BrandIcon } from '../ui/BrandIcon';
import { AgentSwitch, useAgentOff } from './AgentSwitches';
import { type AnyCliPath, pathStatus } from './CliPathField';
import { useSettingReveal } from './reveal';

const C = SETTINGS_NAV.copy;

/** What the header says about the CLI: its version when found, "Not found" when not, nothing while the first check runs. */
function CliChip({ cli }: { cli: AnyCliPath | null }) {
  if (!cli || !cli.check) return null;
  // ticket 1183 r2: a plain fact is text, not a pill.
  if (!cli.check.found) return <span className="sr-only" data-testid="cli-chip" data-found="false">Not found</span>;
  return <span className="sr-only" data-testid="cli-chip" data-found="true">Found</span>;
}

/** The inline confirm under a card's header: names what is cleared, for this CLI only. */
function ForgetConfirm({ cli, name, onDone }: { cli: AgentChoice; name: string; onDone(): void }) {
  return (
    <div data-testid="cli-memory-confirm" className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-muted/40 px-4 py-3">
      <p className="min-w-0 flex-1 type-meta text-muted-foreground"><span className="text-foreground">{LAST_USED.confirm(name)}</span> {LAST_USED.resetHint}</p>
      <div className="flex items-center gap-2">
        <Button variant="secondary" size="sm" onClick={onDone}>{LAST_USED.cancel}</Button>
        <Button variant="primary" size="sm" aria-label={`${LAST_USED.reset}: ${name}`} onClick={() => { resetCliMemory(agentOf(cli)); onDone(); }}>{LAST_USED.resetOne(name)}</Button>
      </div>
    </div>
  );
}

/** How to get an agent that is not here: its install command to copy (never run), or where to get it, and one note. */
function HowToInstall({ agent }: { agent: AgentChoice }) {
  const command = FIRST_RUN.install[agent];
  return (
    <div data-testid="cli-install" className="flex flex-col gap-1 px-4 py-2 type-meta text-muted-foreground">
      {command ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <code className="min-w-0 select-all break-all rounded-md bg-muted px-2 py-1 font-mono text-foreground">{command}</code>
          <Button size="sm" variant="secondary" look="action" onClick={() => void copyText(command, FIRST_RUN.copy.installWhat)}>{START_FAILURE.copy.installCopy}</Button>
        </div>
      ) : null}
      <p>{[command ? '' : agent === 'antigravity' ? ANTIGRAVITY.copy.notFound : FIRST_RUN.copy.installYourself, FIRST_RUN.needsNode[agent] ?? '', CLI_READINESS.neverAuto].filter(Boolean).join(' ')}</p>
    </div>
  );
}

/**
 * The rows behind the agent's "More" (its ⋯ menu): always in the page (so search can find them), shown when the menu asks or when a
 * search result names one.
 */
function useCardMore(keys: readonly string[]): { open: boolean; set(open: boolean): void } {
  const [open, setOpen] = useState(false);
  const wanted = useSettingReveal((s) => s.target !== null && s.target.page === 'profiles' && s.target.key !== undefined && keys.includes(s.target.key));
  useEffect(() => { if (wanted) setOpen(true); }, [wanted]);
  return { open, set: setOpen };
}

/**
 * ticket 2036: one agent in the one table of agents and accounts. Its row has the mark, the name, an update when there is one and the switch;
 * ⋯ (Detect, Set path…, Forget remembered choices…, More) shows on hover or focus. Under it: its accounts. Its own settings, version and
 * "Another account" sit behind More. An agent that is not installed here is its name, the words and
 * "How to install", which opens the command and nothing more; its path, its check and its accounts stay behind More (ticket 2044).
 */
export function CliCard({ id, title, brand, mark, cli, forget, rows, more, moreKeys = [], children, foot, action, missing = false }: {
  id: string;
  title: string;
  brand?: AgentChoice | undefined;
  /** Two or three letters when the agent has no company mark. */
  mark?: string | undefined;
  /** The path handle, when the CLI has a path of its own (Antigravity has none). */
  cli?: AnyCliPath | undefined;
  /** The CLI whose remembered choices "Forget remembered choices…" clears. Absent: no such item. */
  forget?: AgentChoice | undefined;
  /** Rows of the agent itself (its version line), behind More. */
  rows?: ReactNode;
  /** This agent's own settings (its path, plan usage, ...), behind More. */
  more?: ReactNode;
  moreKeys?: readonly string[];
  /** The accounts. */
  children?: ReactNode;
  foot?: ReactNode;
  /** A button on the agent's row (Update). */
  action?: ReactNode;
  /** Not installed here: nothing to switch, its accounts and settings wait behind More. */
  missing?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [confirming, setConfirming] = useState(false);
  const off = useAgentOff(id);
  const fold = useCardMore(moreKeys);
  const [install, setInstall] = useState(false);
  const installId = useId();
  const moreId = useId();
  const painted = mark ? null : brandIconForAgent(brand);
  const forgetHome = SETTING_HOMES['action:forgetCliMemory'];
  const forgetLabel = forgetHome?.kind === 'setting' ? forgetHome.label : 'Forget remembered choices…';
  const hasMore = Boolean(more || rows || foot || missing);
  const entries: MenuEntry[] = [
    ...(cli ? [
      { kind: 'item' as const, id: 'detect', label: cli.detecting ? 'Detecting…' : 'Detect', description: 'Looks for the command and saves where it is', disabled: cli.detecting, onSelect: () => void cli.detect() },
      { kind: 'item' as const, id: 'set-path', label: 'Set path…', onSelect: () => useSettingReveal.getState().show({ page: 'profiles', title: cli.spec.pathKey, key: cli.spec.pathKey }) },
    ] : []),
    ...(forget && !off && !missing ? [{ kind: 'item' as const, id: 'forget', label: forgetLabel, onSelect: () => setConfirming(true) }] : []),
    ...(hasMore ? [{ kind: 'item' as const, id: 'more', label: fold.open ? C.less : C.more, onSelect: () => fold.set(!fold.open) }] : []),
  ];
  // A command that was not found has nothing to switch; a saved path that does not run says why under the row.
  const notFound = Boolean(cli?.check && !cli.check.found);
  const problem = notFound && cli && pathStatus(cli) !== CLI_PATH.missingHere ? pathStatus(cli) : null;
  const state = missing ? CLI_PATH.missingHere : off ? AGENT_PRESENCE.offShort(title) : null;
  return (
    <div role="region" data-cli-card={id} aria-label={title} ref={box} className="flex flex-col border-b border-separator last:border-b-0">
      <header data-reveal-group="" className="group/agent mx-4 flex min-h-11 items-center gap-2">
        {mark ? <span aria-hidden data-agent-mark={mark} className="inline-flex size-4 shrink-0 items-center justify-center type-caption text-muted-foreground">{mark.slice(0, 3)}</span> : painted ? <BrandIcon id={painted} size="icon" /> : null}
        <span role="heading" aria-level={3} className="type-verb text-foreground">{title}</span>
        <CliChip cli={cli ?? null} />
        {state ? <span {...(off ? { 'data-agent-off': '' } : {})} className="min-w-0 type-meta text-subtle-foreground"><Truncate text={state} /></span> : null}
        <span className="flex-1" />
        {entries.length > 0 ? (
          <DropdownMenu label={`${title} agent menu`} align="end" entries={entries}
            trigger={(p) => (
              <IconButton {...p} data-reveal="" label={`${title} agent: more`} size="xs" variant="quiet" {...(forget ? { 'data-setting-action': 'action:forgetCliMemory' } : {})}
                /* the home key of this action stands for the menu item on every card; the first card carries it so the search finds one place */
                {...(forget && id === 'claude' ? { 'data-setting-key': 'action:forgetCliMemory' } : {})}>
                <Ellipsis aria-hidden />
              </IconButton>
            )} />
        ) : null}
        {missing ? <Button size="sm" variant="secondary" look="action" aria-expanded={install} aria-controls={installId} onClick={() => setInstall(!install)}>{WORDS.agent.howToInstall}</Button> : null}
        {off || missing ? null : action}
        {missing || (notFound && !off) ? null : <AgentSwitch id={id} />}
      </header>
      {confirming && forget ? <ForgetConfirm cli={forget} name={title} onDone={() => setConfirming(false)} /> : null}
      {problem && cli && !off && !missing ? <p role="status" data-testid={cli.spec.statusTestId} data-found="false" className="mx-4 border-t border-separator py-2 type-meta text-muted-foreground">{problem}</p> : null}
      {off || missing ? null : children}
      {missing && brand ? <div id={installId} hidden={!install} className="border-t border-separator"><HowToInstall agent={brand} /></div> : null}
      {hasMore ? (
        <div id={moreId} hidden={!fold.open} data-cli-card-more className="border-t border-separator">
          {/* Off: nothing runs, so only its settings are here (a search for its path still lands). */}
          {rows && !off ? <div data-cli-card-rows>{rows}</div> : null}
          {missing && !off ? children : null}
          {more}
          {foot && !off ? <footer className="flex items-center px-4 py-2">{foot}</footer> : null}
        </div>
      ) : null}
    </div>
  );
}
