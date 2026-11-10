import { RUN_SHELL, SETTING_HOMES, SHELL_MODE } from '#config';
import { useEffect } from 'react';
import { loadShellSettings, saveShellSettings, useShellSettings } from '../composer/shellMode';
import { useClient } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { Switch, toast } from '../ui';
import { ListRow, Section, SettingRow, SwitchRow, useHomeValue } from './row';
import { DotSwitchRow } from './trustRows';

const S = RUN_SHELL.settings;

/** The Run settings equal the default (nothing changed, so Reset is dimmed). */
export const runShellIsDefault = (p: { runShellEnabled: boolean; runShellConfirmAll: boolean; runShellOff: readonly string[]; runShellCustom: readonly string[] }): boolean =>
  p.runShellEnabled && !p.runShellConfirmAll && p.runShellOff.length === 0 && p.runShellCustom.length === 0;

/**
 * ticket 541: Settings ▸ Trust ▸ Shell commands (it was on Chats). Per user: switch Run and Paste off, ask before every Run, choose which kinds of command ask
 * first and add your own words. The default asks for the kinds in RUN_SHELL.risky and nothing else. ticket 1165 (wave 4): the rows of the row components; the
 * Reset button is replaced by each row's reset slot. Same writes as before (`prefs.update` with the same keys and values).
 */
function BangRow() {
  const client = useClient();
  const C = SHELL_MODE.copy;
  const on = useShellSettings((s) => s.enabled);
  const loaded = useShellSettings((s) => s.loaded);
  useEffect(() => { void loadShellSettings(client); }, [client]);
  const save = (shellMode: boolean) => {
    void saveShellSettings(client, { shellMode }).then((saved) => {
      if (!saved) toast({ title: "Setting wasn't saved", tone: 'error' });
    });
  };
  const home = SETTING_HOMES.shellMode;
  const label = home?.kind === 'setting' ? home.label : C.settingLabel;
  return (
    <SettingRow k="shellMode" more={C.settingDescription} changed={!on} defaultLabel="On" onReset={() => save(true)} disabled={!loaded} onActivate={() => save(!on)}>
      <Switch aria-label={label} checked={on} disabled={!loaded} onChange={(e) => save(e.target.checked)} />
    </SettingRow>
  );
}

/** The kinds of command that ask before Run: one switch each (on = asks), under one row. */
function RiskyKinds() {
  const m = useHomeValue<readonly string[]>('runShellOff');
  const off = m.value ?? [];
  return (
    <SettingRow k="runShellOff" more={S.risky.description} changed={m.changed} defaultLabel="All ask" onReset={() => m.reset()}
      below={(
        <ul data-run-risky className="flex flex-col gap-1">
          {RUN_SHELL.risky.map((k) => {
            const on = !off.includes(k.id);
            return (
              <li key={k.id} className="flex items-center gap-2 type-ui">
                <span className="min-w-0 flex-1">
                  <span className="block">{k.label}</span>
                  <code className="block type-code text-muted-foreground">{k.example}</code>
                </span>
                <Switch checked={on} aria-label={k.label} data-risky-id={k.id} onChange={() => m.set(on ? [...off, k.id] : off.filter((x) => x !== k.id))} />
              </li>
            );
          })}
        </ul>
      )} />
  );
}

export function RunShellSettings({ bang = false }: { bang?: boolean }) {
  const prefs = usePrefs();
  const add = (w: string): void => {
    const word = w.trim().slice(0, RUN_SHELL.maxWordLength);
    if (word === '' || prefs.runShellCustom.some((x) => x.toLowerCase() === word.toLowerCase())) return;
    prefs.update({ runShellCustom: [...prefs.runShellCustom, word] });
  };
  return (
    <Section name={S.group}>
      <div data-run-shell className="contents">
        {bang ? <BangRow /> : null}
        <SwitchRow k="runShellEnabled" more={S.enabled.description} />
        {prefs.runShellEnabled ? (
          <>
            <DotSwitchRow k="runShellConfirmAll" more={S.confirmAll.description} />
            <RiskyKinds />
            <ListRow k="runShellCustom" more={S.custom.description} items={prefs.runShellCustom} placeholder={S.custom.placeholder}
              onAdd={add} onRemove={(w) => prefs.update({ runShellCustom: prefs.runShellCustom.filter((x) => x !== w) })} />
          </>
        ) : null}
      </div>
    </Section>
  );
}
