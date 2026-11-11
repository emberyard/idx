import { SETTINGS_RESET } from '#config';
import { type ReactNode, useMemo, useRef, useState } from 'react';
import { muteShortcut } from '../keys/hints';
import { useLearn } from '../keys/learnStore';
import { usePrefs, type Prefs } from '../theme/prefs';
import { type ThemePreference, useTheme } from '../theme/theme';
import { Button, Dialog, toast } from '../ui';
import { DEFAULT_RESET_VALUES, hasReset, pendingResets, type ResetChange, type ResetValues } from './resetModel';

const C = SETTINGS_RESET.copy;

/**
 * ticket 589, ticket 1165: "Reset this page\u2026" lives in the page's \u22EF menu, only while something in that page differs from its default; the confirm lists each setting with
 * what it is now and what it goes back to. It writes only the keys named in `SETTINGS_RESET.sections`, so sign-in, accounts, trust levels set per project and stored
 * credentials are out of its reach (`SETTINGS_RESET.excluded`). `useSettingsReset` gives the menu its entry; `dialog` is rendered once beside the menu.
 */
export function useSettingsReset(section: string, title: string): { count: number; open(): void; dialog: ReactNode } {
  const prefs = usePrefs();
  const theme = useTheme((t) => t.preference);
  const setTheme = useTheme((t) => t.setPreference);
  const muted = useLearn((l) => l.state.muted);
  const [open, setOpen] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const current = useMemo<ResetValues>(() => ({ ...prefs, theme, mutedShortcuts: Object.keys(muted) }), [prefs, theme, muted]);
  const changes = useMemo(() => (hasReset(section) ? pendingResets(section, current) : []), [section, current]);
  const apply = (list: readonly ResetChange[]): void => {
    const patch: Record<string, unknown> = {};
    for (const c of list) {
      for (const k of [...c.keys, ...c.alsoRestore]) {
        if (k === 'theme') setTheme(DEFAULT_RESET_VALUES.theme as ThemePreference);
        else if (k === 'mutedShortcuts') for (const id of Object.keys(muted)) muteShortcut(id as Parameters<typeof muteShortcut>[0], false);
        else patch[k] = DEFAULT_RESET_VALUES[k];
      }
    }
    if (Object.keys(patch).length > 0) prefs.update(patch as Partial<Prefs>);
    setOpen(false);
    toast({ title: C.done(list.length), tone: 'success' });
  };
  const dialog = changes.length === 0 ? null : (
    <Dialog open={open} onOpenChange={setOpen} title={C.title(title)} description={C.intro(changes.length)} initialFocusRef={cancel}>
      <div className="flex flex-col gap-3 p-4">
        <ul data-testid="settings-reset-list" className="flex max-h-licence-text-max flex-col gap-1.5 overflow-y-auto rounded-lg border border-border bg-well p-3 type-ui">
          {changes.map((c) => (
            <li key={c.keys.join('+')} className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-medium">{c.label}</span>
              <span className="text-muted-foreground">{C.change(c.from, c.to)}</span>
            </li>
          ))}
        </ul>
        <p className="type-meta text-muted-foreground">{C.kept}</p>
        <div className="flex justify-end gap-2">
          <Button ref={cancel} variant="secondary" onClick={() => setOpen(false)}>{C.cancel}</Button>
          <Button data-testid="settings-reset-confirm" onClick={() => apply(changes)}>{C.confirm}</Button>
        </div>
      </div>
    </Dialog>
  );
  return { count: changes.length, open: () => setOpen(true), dialog };
}
