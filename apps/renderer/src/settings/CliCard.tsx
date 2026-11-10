import { LAST_USED, SETTING_HOMES, SETTINGS_NAV, type AgentChoice } from '#config';
import { ChevronRight, EllipsisVertical } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { resetCliMemory } from '../composer/cliMemory';
import { cn } from '../lib/cn';
import { agentOf } from '../store/modes';
import { Badge, Button, DropdownMenu, IconButton, type MenuEntry } from '../ui';
import { BrandIcon } from '../ui/BrandIcon';
import { type AnyCliPath, CliPathLine } from './CliPathField';
import { useSettingReveal } from './reveal';

const C = SETTINGS_NAV.copy;

/** What the header says about the CLI: its version when found, "Not found" when not, nothing while the first check runs. */
function CliChip({ cli }: { cli: AnyCliPath | null }) {
  if (!cli || !cli.check) return null;
  if (!cli.check.found) return <Badge tone="neutral" data-testid="cli-chip" data-found="false">Not found</Badge>;
  return <Badge tone="neutral" data-testid="cli-chip" data-found="true">{cli.check.version ? `v${cli.check.version}` : 'Found'}</Badge>;
}

/** The inline confirm under a card's header: names what is cleared, for this CLI only. */
function ForgetConfirm({ cli, name, onDone }: { cli: AgentChoice; name: string; onDone(): void }) {
  return (
    <div data-testid="cli-memory-confirm" className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-muted/40 px-4 py-3">
      <p className="min-w-0 flex-1 type-meta text-muted-foreground"><span className="text-foreground">{LAST_USED.confirm(name)}</span> {LAST_USED.resetHint}</p>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={onDone}>{LAST_USED.cancel}</Button>
        <Button size="sm" aria-label={`${LAST_USED.reset}: ${name}`} onClick={() => { resetCliMemory(agentOf(cli)); onDone(); }}>{LAST_USED.resetOne(name)}</Button>
      </div>
    </div>
  );
}

/** The rows behind a card's "More": always in the page (so search can find them), shown when opened or when a search result names one. */
function CardMore({ keys, children }: { keys: readonly string[]; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const wanted = useSettingReveal((s) => s.target !== null && s.target.page === 'profiles' && s.target.key !== undefined && keys.includes(s.target.key));
  useEffect(() => { if (wanted) setOpen(true); }, [wanted]);
  const id = useId();
  return (
    <>
      <div className="border-t border-border/70 px-4 py-2">
        <button type="button" aria-expanded={open} aria-controls={id} data-testid="cli-card-more" onClick={() => setOpen(!open)}
          className="inline-flex items-center gap-1 type-meta font-medium text-muted-foreground transition-quick hover:text-foreground focus-ring">
          <ChevronRight aria-hidden className={cn('size-icon-sm transition-quick', open && 'rotate-90')} />{open ? C.less : C.more}
        </button>
      </div>
      <div id={id} hidden={!open} data-cli-card-more>{children}</div>
    </>
  );
}

/**
 * ticket 1165: one card per CLI, its accounts inside. The header has the CLI's mark, name, what the check found and the ⋯ menu (Detect, Set path…,
 * Forget remembered choices…). Under it: the path line, the card's own rows, its accounts, then the foot (Add account).
 */
export function CliCard({ id, title, brand, cli, forget, rows, more, moreKeys = [], children, foot, bare = false }: {
  id: string;
  title: string;
  brand?: AgentChoice | undefined;
  /** The path handle, when the CLI has a path of its own (Antigravity has none). */
  cli?: AnyCliPath | undefined;
  /** The CLI whose remembered choices "Forget remembered choices…" clears. Absent: no such item. */
  forget?: AgentChoice | undefined;
  /** Rows right under the path line (Read plan usage, the "Offer in the picker" switch). */
  rows?: ReactNode;
  /** The card's More: rows kept behind a text button. */
  more?: ReactNode;
  moreKeys?: readonly string[];
  /** The accounts. */
  children?: ReactNode;
  foot?: ReactNode;
  /** No header (a card whose title is its section). */
  bare?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [confirming, setConfirming] = useState(false);
  const forgetHome = SETTING_HOMES['action:forgetCliMemory'];
  const forgetLabel = forgetHome?.kind === 'setting' ? forgetHome.label : 'Forget remembered choices…';
  const entries: MenuEntry[] = [
    ...(cli ? [
      { kind: 'item' as const, id: 'detect', label: cli.detecting ? 'Detecting…' : 'Detect', description: 'Looks for the command and saves where it is', disabled: cli.detecting, onSelect: () => void cli.detect() },
      { kind: 'item' as const, id: 'set-path', label: 'Set path…', onSelect: () => { cli.setEditing(true); setTimeout(() => box.current?.querySelector<HTMLInputElement>('[data-settings-row] input')?.focus(), 0); } },
    ] : []),
    ...(forget ? [{ kind: 'item' as const, id: 'forget', label: forgetLabel, onSelect: () => setConfirming(true) }] : []),
  ];
  return (
    <section data-cli-card={id} aria-label={title} ref={box} className="flex flex-col rounded-lg border border-border bg-card">
      {bare ? null : (
        <header className="flex min-h-12 items-center gap-2 border-b border-border/70 px-4 py-2">
          {brand ? <BrandIcon id={brand} size="icon" /> : null}
          <h3 className="card-title">{title}</h3>
          <CliChip cli={cli ?? null} />
          <span className="flex-1" />
          {entries.length > 0 ? (
            <DropdownMenu label={`${title} CLI menu`} align="end" entries={entries}
              trigger={(p) => (
                <IconButton {...p} label={`${title} CLI: more`} size="xs" variant="ghost-muted" {...(forget ? { 'data-setting-action': 'action:forgetCliMemory' } : {})}
                  /* the home key of this action stands for the menu item on every card; the first card carries it so the search finds one place */
                  {...(forget && id === 'claude' ? { 'data-setting-key': 'action:forgetCliMemory' } : {})}>
                  <EllipsisVertical aria-hidden />
                </IconButton>
              )} />
          ) : null}
        </header>
      )}
      {confirming && forget ? <ForgetConfirm cli={forget} name={title} onDone={() => setConfirming(false)} /> : null}
      {cli ? <CliPathLine cli={cli} /> : null}
      {rows}
      {children}
      {more ? <CardMore keys={moreKeys}>{more}</CardMore> : null}
      {foot ? <footer className="flex items-center border-t border-border/70 px-4 py-2">{foot}</footer> : null}
    </section>
  );
}
