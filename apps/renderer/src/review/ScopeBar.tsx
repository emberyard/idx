import { REVIEW } from '@idx/protocol/config-review';
import { ChevronDown, Maximize2, WrapText } from 'lucide-react';
import { keysFor, PANES } from '#config';
import type { ChangesScope } from '../host/rpc';
import { useGroup } from '../panel/GroupSlot';
import { Button, DropdownMenu, IconButton, type MenuEntry, Segmented, Tooltip } from '../ui';
import { MoreIcon } from '../ui/icons';

const C = REVIEW.copy;

export interface TurnChoice { messageId: string; label: string; checked: boolean }

export interface ScopeChipProps {
  scope: ChangesScope;
  onScope: (s: ChangesScope) => void;
  /** Why a scope cannot be shown (tooltip); a scope with an entry is disabled. */
  disabled: Partial<Record<ChangesScope, string>>;
  turns: readonly TurnChoice[];
  turnLabel: string;
  onTurn: (messageId: string) => void;
}

/** ticket 2034: what is being compared, as one quiet button: the three scopes, and under them which reply when the chat changed files in several. */
export function ScopeChip(p: ScopeChipProps) {
  const scopes: MenuEntry[] = (['turn', 'commit', 'chat'] as const).map((s) => ({
    kind: 'item', id: `scope-${s}`, label: C.scope[s], checked: p.scope === s, disabled: p.disabled[s] !== undefined, stays: true,
    ...(p.disabled[s] ? { tooltip: p.disabled[s] } : {}), onSelect: () => p.onScope(s),
  }));
  const turns: MenuEntry[] = p.turns.length > 1 ? [
    { kind: 'separator', id: 'sep-turns' },
    ...p.turns.map((t): MenuEntry => ({ kind: 'item', id: t.messageId, label: t.label, checked: p.scope === 'turn' && t.checked, onSelect: () => { p.onScope('turn'); p.onTurn(t.messageId); } })),
  ] : [];
  // An earlier reply says which one it is.
  const shown = p.scope === 'turn' && p.turns.length > 1 && p.turnLabel !== C.scopeLatestTurn ? p.turnLabel : C.scope[p.scope];
  return (
    <DropdownMenu label={C.scopeLabel} entries={[...scopes, ...turns]}
      trigger={(t) => <Button {...t} size="sm" variant="quiet" data-testid="scope-chip" className="min-w-0 shrink text-meta font-normal text-muted-foreground"><span className="truncate">{shown}</span><ChevronDown aria-hidden /></Button>} />
  );
}

export interface ViewToolsProps {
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
 * The view's own controls: Unified / Split only while the panel is wide enough for Split (a disabled half is noise), the line-wrap toggle as a
 * visible button (a cut-off line has a way out in sight), the panel's expand and the ... menu.
 */
export function ViewTools(p: ViewToolsProps) {
  const expand = useGroup()?.expand;
  const expanded = !!expand?.expanded && !expand.blocked;
  const keys = expand?.blocked ? undefined : keysFor('panel.maximize');
  return (
    <>
      {p.splitOff ? null : (
        <Segmented<'unified' | 'split'> label="Diff layout" size="xs" value={p.mode} onValueChange={p.onMode}
          options={[{ value: 'unified', label: C.unified }, { value: 'split', label: C.split }]} />
      )}
      <Tooltip label={C.wrap}>
        <IconButton label={C.wrap} size="sm" variant="quiet" aria-pressed={p.wrap} data-testid="wrap-toggle" onClick={p.onWrap}><WrapText /></IconButton>
      </Tooltip>
      {expand && !expanded ? (
        <Tooltip label={expand.blocked ?? PANES.copy.expandHint} {...(keys ? { keys } : {})}>
          <IconButton label={PANES.copy.expand} size="sm" variant="quiet" data-panel-expand="files" disabled={!!expand.blocked} onClick={expand.toggle}><Maximize2 /></IconButton>
        </Tooltip>
      ) : null}
      <DropdownMenu label="More" entries={[
        { kind: 'item', id: 'whitespace', label: C.whitespace, checked: p.whitespaceHidden, onSelect: p.onWhitespace },
        ...p.menu,
      ]} align="end" openOn="first"
        trigger={(t) => <IconButton {...t} label="More" size="sm" variant="quiet"><MoreIcon /></IconButton>} />
    </>
  );
}
