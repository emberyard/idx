import { REVIEW } from '@idx/protocol/config-review';
import { ChevronDown, Ellipsis, WrapText } from 'lucide-react';
import type { ChangesScope } from '../host/rpc';
import { Button, DropdownMenu, IconButton, type MenuEntry, Segmented } from '../ui';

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
      <div className="flex min-w-0 items-center gap-1" role="group" aria-label="Which changes">
        <Segmented<ChangesScope> label="Changes scope" size="xs" value={p.scope} onValueChange={p.onScope}
          options={(['turn', 'commit', 'chat'] as const).map((s) => ({ value: s, label: C.scope[s], disabled: p.disabled[s] !== undefined, ...(p.disabled[s] ? { hint: p.disabled[s] } : {}) }))} />
        {p.scope === 'turn' && p.turns.length > 1 ? (
          <DropdownMenu label="Turn" entries={p.turns.map((t) => ({ kind: 'item' as const, id: t.messageId, label: t.label, checked: t.checked, onSelect: () => p.onTurn(t.messageId) }))}
            trigger={(t) => <Button {...t} size="sm" variant="ghost" data-testid="turn-picker">{p.turnLabel}<ChevronDown /></Button>} />
        ) : null}
      </div>
      <div className="ml-auto flex items-center gap-1 border-l border-border pl-2" role="group" aria-label="How to read the diff">
      <Segmented<'unified' | 'split'> label="Diff layout" size="xs" value={p.mode} onValueChange={p.onMode}
        options={[{ value: 'unified', label: C.unified }, { value: 'split', label: C.split, disabled: p.splitOff, ...(p.splitOff ? { hint: C.tooNarrow } : {}) }]} />
      <DropdownMenu label="More" entries={[
        { kind: 'item', id: 'wrap', label: C.wrap, icon: WrapText, checked: p.wrap, onSelect: p.onWrap },
        { kind: 'item', id: 'whitespace', label: C.whitespace, checked: p.whitespaceHidden, onSelect: p.onWhitespace },
        ...p.menu,
      ]} align="end" openOn="first"
        trigger={(t) => <IconButton {...t} label="More" size="xs" variant="quiet"><Ellipsis /></IconButton>} />
      </div>
    </div>
  );
}
