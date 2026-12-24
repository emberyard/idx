import { REVIEW } from '@idx/protocol/config-review';
import { ChevronDown, WrapText } from 'lucide-react';
import type { ChangesScope } from '../host/rpc';
import { Button, DropdownMenu, IconButton, type MenuEntry, Segmented, Tooltip } from '../ui';
import { MoreIcon } from '../ui/icons';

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

/**
 * The 32 px bar, ONE row (ticket 1247): the scope switch with the turn picker inside "This turn", then the view controls: Unified / Split only while the
 * panel is wide enough for Split (a disabled half is noise), the line-wrap toggle as a visible button (a cut-off line has a way out in sight), and ⋯.
 */
export function ScopeBar(p: ScopeBarProps) {
  return (
    <div data-testid="scope-bar" className="flex min-h-control shrink-0 items-center gap-2 border-b border-border px-2 py-0.5">
      <Segmented<ChangesScope> label="Changes scope" size="xs" value={p.scope} onValueChange={p.onScope}
        options={(['turn', 'commit', 'chat'] as const).map((s) => ({ value: s, label: C.scope[s], disabled: p.disabled[s] !== undefined, ...(p.disabled[s] ? { hint: p.disabled[s] } : {}) }))} />
      {p.scope === 'turn' && p.turns.length > 1 ? (
        <DropdownMenu label="Turn" entries={p.turns.map((t) => ({ kind: 'item' as const, id: t.messageId, label: t.label, checked: t.checked, onSelect: () => p.onTurn(t.messageId) }))}
          trigger={(t) => <Button {...t} size="sm" variant="ghost" data-testid="turn-picker" className="min-w-0 shrink"><span className="truncate">{p.turnLabel}</span><ChevronDown /></Button>} />
      ) : null}
      <div className="min-w-0 flex-1" />
      {p.splitOff ? null : (
        <Segmented<'unified' | 'split'> label="Diff layout" size="xs" value={p.mode} onValueChange={p.onMode}
          options={[{ value: 'unified', label: C.unified }, { value: 'split', label: C.split }]} />
      )}
      <Tooltip label={C.wrap}>
        <IconButton label={C.wrap} size="xs" variant="quiet" aria-pressed={p.wrap} data-testid="wrap-toggle" onClick={p.onWrap}><WrapText /></IconButton>
      </Tooltip>
      <DropdownMenu label="More" entries={[
        { kind: 'item', id: 'whitespace', label: C.whitespace, checked: p.whitespaceHidden, onSelect: p.onWhitespace },
        ...p.menu,
      ]} align="end" openOn="first"
        trigger={(t) => <IconButton {...t} label="More" size="xs" variant="quiet"><MoreIcon /></IconButton>} />
    </div>
  );
}
