import { QUICK_ENTRY, quickKeysAllowed, quickKeysOf, type QuickKeyState } from '@idx/protocol/config-quick-entry';
import { useEffect, useState } from 'react';
import { preload } from '../host/preload';
import { formatShortcut } from '../lib/format';
import { Button } from '../ui';
import { Section, SettingRow, useHomeValue, type Encoding } from './row';

const C = QUICK_ENTRY.copy.settings;
/** Stored: absent = the default key, null = no key. */
const KEYS: Encoding<string | null> = {
  read: (raw) => (raw === undefined ? QUICK_ENTRY.defaultKeys : typeof raw === 'string' ? raw : null),
  write: (v) => v,
  default: QUICK_ENTRY.defaultKeys,
};

/** ticket 1908: the key that opens Quick entry from any app: set, clear, and a plain line when it does not work. Not drawn where there is no app window (the browser). */
export function QuickEntrySection() {
  const api = preload().quickEntry;
  const m = useHomeValue<string | null>(QUICK_ENTRY.settingKey, KEYS);
  const [key, setKey] = useState<QuickKeyState | null>(null);
  const [taking, setTaking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { value, set } = m;
  useEffect(() => {
    if (!api) return undefined;
    void api.keyState().then(setKey, () => undefined);
    return api.onKeyState(setKey);
  }, [api]);
  useEffect(() => {
    if (!taking) return undefined;
    const on = (e: KeyboardEvent): void => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey) { setTaking(false); setProblem(null); return; }
      const keys = quickKeysOf(e);
      if (keys === null) return; // only ⌃ ⌥ ⇧ ⌘ so far
      if (!quickKeysAllowed(keys)) { setProblem(C.needsModifier); return; }
      setProblem(null);
      setTaking(false);
      set(keys);
    };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, [taking, set]);
  if (!api) return null;
  // Main's answer counts only for the key shown here.
  const state = key?.keys === value ? key : null;
  const error = problem ?? (state?.state === 'taken' ? C.taken(state.by ?? '') : state?.state === 'refused' ? C.refused : undefined);
  return (
    <Section name="Quick entry" heading={false}>
      <SettingRow k={QUICK_ENTRY.settingKey} changed={m.changed} defaultLabel={formatShortcut(QUICK_ENTRY.defaultKeys)} onReset={() => m.reset()} more={C.more} {...(error ? { error } : {})}>
        <span data-testid="quick-key" className="type-ui text-muted-foreground">{taking ? C.press : value === null ? C.none : formatShortcut(value)}</span>
        {value !== null && !taking ? <Button size="sm" variant="quiet" disabled={!m.ready} onClick={() => set(null)}>{C.clear}</Button> : null}
        <Button size="sm" variant="secondary" disabled={!m.ready} aria-pressed={taking} data-testid="quick-key-set" onClick={() => { setProblem(null); setTaking(!taking); }}>{C.set}</Button>
      </SettingRow>
    </Section>
  );
}
