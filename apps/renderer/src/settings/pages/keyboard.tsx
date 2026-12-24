import { SHORTCUT_LEARNING, SHORTCUT_SCOPE_LABELS, SHORTCUTS, type ShortcutScope, shortcutInfo, type ShortcutId, INTERRUPT } from '#config';
import { Search } from 'lucide-react';
import { useId, useState } from 'react';
import { muteShortcut, resetShortcutHints } from '../../keys/hints';
import { useLearn } from '../../keys/learnStore';
import { loadVimSettings, saveVimSettings, useVimSettings } from '../../composer/vimSettings';
import { useClient } from '../../store/context';
import { usePrefs } from '../../theme/prefs';
import { formatShortcut } from '../../lib/format';
import { Button, Input, toast } from '../../ui';
import { type Choice, ActionRow, AdvancedFold, KeysRow, Section, Sections, SegmentedRow, SettingRow, SwitchRow } from '../row';
import { useEffect } from 'react';
import { QuickEntrySection } from '../QuickEntryRow';
import { ownModel } from './models';
import { advancedCount } from './count';

const C = SHORTCUT_LEARNING.copy;
/** ticket 1327: the one row that stands for the shortcut list until it is opened. */
const SHORTCUT_LIST_ROW = { label: 'Keyboard shortcuts', help: (n: number) => `${n} shortcuts, grouped by where each one works.`, show: 'Show all', hide: 'Hide' } as const;
const MODES: readonly Choice<'normal' | 'relentless'>[] = SHORTCUT_LEARNING.hints.modeIds.map((id) => ({ value: id as 'normal' | 'relentless', label: C.modeLabels[id] }));

/** ticket 359: vim keys in the message box. Off until turned on, because it changes what typing does. Kept by the composer's own store so the box changes at once. */
function VimRow() {
  const client = useClient();
  const on = useVimSettings((s) => s.enabled);
  const loaded = useVimSettings((s) => s.loaded);
  useEffect(() => { void loadVimSettings(client); }, [client]);
  const save = (composerVim: boolean) => {
    void saveVimSettings(client, composerVim).then((saved) => { if (!saved) toast({ title: "Setting wasn't saved", tone: 'error' }); });
  };
  return <SwitchRow k="composerVim" model={ownModel<boolean>({ value: on, default: false, ready: loaded, set: save, label: 'Vim keys in the message box' })} />;
}

/** ticket 498: shortcuts the person asked not to be reminded about, each with a way back. */
function MutedRow() {
  const mutedMap = useLearn((l) => l.state.muted);
  const muted = Object.keys(mutedMap) as ShortcutId[];
  return (
    <SettingRow k="mutedShortcuts"
      below={muted.length === 0 ? null : (
        // ticket 1259: each muted hint is a full 40 px line with a hairline, its way back a quiet text button (three stacked buttons read as cramped).
        <ul data-testid="muted-hints" className="-mx-4 -mb-2 flex flex-col border-t border-border">
          {muted.map((id) => (
            <li key={id} className="flex min-h-10 items-center justify-between gap-3 border-b border-border px-4 type-ui last:border-b-0">
              <span className="min-w-0 truncate text-foreground">{shortcutInfo(id).label}</span>
              <Button size="sm" variant="quiet" onClick={() => muteShortcut(id, false)}>{C.unmute}</Button>
            </li>
          ))}
        </ul>
      )}>
      <span data-setting-key="action:unmuteHint" {...(muted.length === 0 ? { 'data-testid': 'muted-none' } : {})} className="type-meta text-muted-foreground">{muted.length === 0 ? C.mutedNone : `${muted.length} muted`}</span>
    </SettingRow>
  );
}

/** The shortcut list, read only (rebinding is not built, open point 2), with a filter. Every key comes from the one table in config.ts. */
function ShortcutList() {
  const [query, setQuery] = useState('');
  const scopes = Object.keys(SHORTCUT_SCOPE_LABELS) as ShortcutScope[];
  const q = query.trim().toLowerCase();
  const match = (s: (typeof SHORTCUTS)[number]) => q === '' || s.label.toLowerCase().includes(q) || formatShortcut(s.keys[0] ?? '').toLowerCase().includes(q) || s.keys.some((k) => k.toLowerCase().includes(q));
  const shown = scopes.map((scope) => ({ scope, rows: SHORTCUTS.filter((s) => s.scope === scope && match(s)) })).filter((g) => g.rows.length > 0);
  return (
    <>
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-icon-sm -translate-y-1/2 text-muted-foreground" />
        <Input type="search" size="sm" aria-label="Filter shortcuts" data-testid="shortcut-filter" placeholder="Filter shortcuts" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9 [&::-webkit-search-cancel-button]:hidden" />
      </div>
      {shown.length === 0 ? <p className="type-meta text-muted-foreground">No shortcut matches.</p> : null}
      {shown.map(({ scope, rows }) => (
        <Section key={scope} name={SHORTCUT_SCOPE_LABELS[scope]}>
          {rows.map((s) => <KeysRow key={s.id} label={s.label} keys={s.keys} />)}
        </Section>
      ))}
    </>
  );
}

/**
 * ticket 1327: the shortcut list is one row, "Keyboard shortcuts", that opens the whole list in place. Closed at rest: inlined, it made
 * Appearance 8,600 px tall. The count says what is behind the row.
 */
function ShortcutsFold() {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <Section name="Shortcuts" heading={false}>
        <SettingRow label={SHORTCUT_LIST_ROW.label} help={SHORTCUT_LIST_ROW.help(SHORTCUTS.length)}>
          <Button size="sm" variant="secondary" data-testid="shortcut-list-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{open ? SHORTCUT_LIST_ROW.hide : SHORTCUT_LIST_ROW.show}</Button>
        </SettingRow>
      </Section>
      {open ? <div id={id} data-testid="shortcut-list" className="flex flex-col gap-7"><ShortcutList /></div> : null}
    </>
  );
}

/**
 * Keyboard (ticket 1165, L1; ticket 1680: two rows, the rest in Advanced): Show shortcut hints · the shortcut list, then Advanced: Message box · Hints. "Open the shortcuts guide" is gone: the guide opens with its key and from ⌘K.
 * The Shortcuts section is the read-only list, grouped by where each key works, with a filter box.
 */
export function Keyboard() {
  const hintsOn = usePrefs((s) => s.showShortcutHints);
  return (
    <Sections>
      <Section name="Hints" heading={false}>
        <SwitchRow k="showShortcutHints" />
      </Section>
      <QuickEntrySection />
      <ShortcutsFold />
      <AdvancedFold count={advancedCount('shortcuts')}>
        <Section name="Message box">
          <SwitchRow k="stopWithSingleEsc" more={INTERRUPT.setting.description} />
          <VimRow />
        </Section>
        <Section name="Hints">
          <SegmentedRow<'normal' | 'relentless'> k="shortcutHintMode" options={MODES} disabled={!hintsOn} more={C.modeDescription} />
          <ActionRow k="action:resetShortcutHints" action={C.resetHints} onClick={resetShortcutHints} more={C.resetHintsDescription} />
          <MutedRow />
        </Section>
      </AdvancedFold>
    </Sections>
  );
}
