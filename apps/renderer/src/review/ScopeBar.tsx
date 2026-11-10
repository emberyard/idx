import { REVIEW } from '@idx/protocol/config-review';
import { ChevronDown, Ellipsis, WrapText } from 'lucide-react';
import type { ChangesScope } from '../host/rpc';
import { Button, DropdownMenu, IconButton, type MenuEntry, Segmented, Tooltip } from '../ui';

const C = REVIEW.copy;

export interface TurnChoice { messageId: string; label: string; checked: boolean }

export interface ScopeBarProps {
  scope: ChangesScope;
  onScope: (s: ChangesScope) => void;
  /** Why a scope cannot be shown (tooltip); a scope with an entry is disabled. */
  disabled: Partial<Record<ChangesScope, string>>;
  turns: readonly TurnChoice[];
  turnLabel: string;
  onTurn: (messageId: string) => void;
  mode: 'unified' | 'split';
  splitOff: boolean;
  onMode: (m: 'unified' | 'split') => void;
  wrap: boolean;
  onWrap: () => void;
  whitespaceHidden: boolean;
  onWhitespace: () => void;
  menu: MenuEntry[];
}

/** The 32 px bar: the scope switch with the turn picker inside "This turn", then the layout controls and the ⋯ menu. */
export function ScopeBar(p: ScopeBarProps) {
  return (
    <div data-testid="scope-bar" className="flex min-h-control shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-2 py-0.5">
      <Segmented<ChangesScope> label="Changes scope" size="xs" value={p.scope} onValueChange={p.onScope}
        options={(['turn', 'commit', 'chat'] as const).map((s) => ({ value: s, label: C.scope[s], disabled: p.disabled[s] !== undefined, ...(p.disabled[s] ? { hint: p.disabled[s] } : {}) }))} />
      {p.scope === 'turn' && p.turns.length > 1 ? (
        <DropdownMenu label="Turn" entries={p.turns.map((t) => ({ kind: 'item' as const, id: t.messageId, label: t.label, checked: t.checked, onSelect: () => p.onTurn(t.messageId) }))}
          trigger={(t) => <Button {...t} size="xs" variant="ghost" data-testid="turn-picker">{p.turnLabel}<ChevronDown /></Button>} />
      ) : null}
      <div className="flex-1" />
      <Segmented<'unified' | 'split'> label="Diff layout" size="xs" value={p.mode} onValueChange={p.onMode}
        options={[{ value: 'unified', label: C.unified }, { value: 'split', label: C.split, disabled: p.splitOff, ...(p.splitOff ? { hint: C.tooNarrow } : {}) }]} />
      <Tooltip label={C.wrap}>
        <IconButton label={C.wrap} size="xs" variant="ghost-muted" aria-pressed={p.wrap} data-testid="wrap-toggle" onClick={p.onWrap}><WrapText /></IconButton>
      </Tooltip>
      <Button size="xs" variant="ghost-muted" aria-pressed={p.whitespaceHidden} data-testid="whitespace-toggle" onClick={p.onWhitespace}>{C.whitespace}</Button>
      <DropdownMenu label="More" entries={p.menu} align="end" openOn="first"
        trigger={(t) => <IconButton {...t} label="More" size="xs" variant="ghost-muted"><Ellipsis /></IconButton>} />
    </div>
  );
}
