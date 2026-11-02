import { RUN_SHELL, SHELL_MODE } from '#config';
import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { loadShellSettings, saveShellSettings, useShellSettings } from '../composer/shellMode';
import { useClient } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { Button, IconButton, Input, Switch, toast } from '../ui';
import { Row } from './parts';

const S = RUN_SHELL.settings;

/** The Run settings equal the default (nothing changed, so Reset is dimmed). */
export const runShellIsDefault = (p: { runShellEnabled: boolean; runShellConfirmAll: boolean; runShellOff: readonly string[]; runShellCustom: readonly string[] }): boolean =>
  p.runShellEnabled && !p.runShellConfirmAll && p.runShellOff.length === 0 && p.runShellCustom.length === 0;

/**
 * ticket 541: Settings ▸ General ▸ Run shell commands from chat. Per user: switch Run and Paste off, ask before every Run, choose which
 * kinds of command ask first and add your own words. Reset to default puts all of it back (the default asks for the kinds in
 * RUN_SHELL.risky and nothing else).
 */
/** `!` commands, shown inside the shell group on Chats. */
function BangRow() {
  const client = useClient();
  const C = SHELL_MODE.copy;
  const on = useShellSettings((s) => s.enabled);
  const loaded = useShellSettings((s) => s.loaded);
  useEffect(() => { void loadShellSettings(client); }, [client]);
  return (
    <Row label={C.settingLabel} description={C.settingDescription}>
      <Switch aria-label={C.settingLabel} checked={on} disabled={!loaded}
        onChange={(e) => {
          void saveShellSettings(client, { shellMode: e.target.checked }).then((saved) => {
            if (!saved) toast({ title: "Setting wasn't saved", tone: 'error' });
          });
        }} />
    </Row>
  );
}

export function RunShellSettings({ bang = false }: { bang?: boolean }) {
  const prefs = usePrefs();
  const [word, setWord] = useState('');
  const add = (): void => {
    const w = word.trim();
    if (w === '' || prefs.runShellCustom.some((x) => x.toLowerCase() === w.toLowerCase())) { setWord(''); return; }
    prefs.update({ runShellCustom: [...prefs.runShellCustom, w] });
    setWord('');
  };
  return (
    <section data-run-shell className="border-b border-border last:border-b-0">
      <div className="flex items-start justify-between gap-3 px-4 py-3">
        <div className="min-w-0 text-left">
          <p className="text-sm font-medium">{S.group}</p>
          <p className="text-xs text-muted-foreground">{S.sectionHint}</p>
        </div>
        <Button variant="outline" size="sm" data-run-reset disabled={runShellIsDefault(prefs)}
          onClick={() => { prefs.update({ runShellEnabled: true, runShellConfirmAll: false, runShellOff: [], runShellCustom: [] }); toast({ title: S.resetDone, tone: 'success' }); }}>{S.reset}</Button>
      </div>
      <div className="pl-6">
      {bang ? <BangRow /> : null}
      <Row label={S.enabled.label} description={S.enabled.description}>
        <Switch aria-label={S.enabled.label} checked={prefs.runShellEnabled} onChange={(e) => prefs.update({ runShellEnabled: e.target.checked })} />
      </Row>
      {prefs.runShellEnabled ? (
        <>
          <Row label={S.confirmAll.label} description={S.confirmAll.description}>
            <Switch aria-label={S.confirmAll.label} checked={prefs.runShellConfirmAll} onChange={(e) => prefs.update({ runShellConfirmAll: e.target.checked })} />
          </Row>
          <Row label={S.risky.label} description={S.risky.description}>
            <ul data-run-risky className="flex w-full min-w-60 flex-col items-stretch gap-1 text-left">
              {RUN_SHELL.risky.map((k) => {
                const on = !prefs.runShellOff.includes(k.id);
                return (
                  <li key={k.id} className="flex items-center justify-start gap-2 text-left text-sm">
                    <span className="min-w-0 flex-1 text-left">
                      <span className="block">{k.label}</span>
                      <code className="block text-left font-mono text-xs text-muted-foreground">{k.example}</code>
                    </span>
                    <Switch checked={on} aria-label={k.label} data-risky-id={k.id}
                      onChange={() => prefs.update({ runShellOff: on ? [...prefs.runShellOff, k.id] : prefs.runShellOff.filter((x) => x !== k.id) })} />
                  </li>
                );
              })}
            </ul>
          </Row>
          <Row label={S.custom.label} description={S.custom.description}>
            <div className="flex min-w-60 flex-col gap-1.5">
              <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); add(); }}>
                <Input value={word} onChange={(e) => setWord(e.target.value)} placeholder={S.custom.placeholder} aria-label={S.custom.label} maxLength={RUN_SHELL.maxWordLength} className="w-52" />
                <Button type="submit" variant="outline" size="sm" disabled={word.trim() === ''}>{S.custom.add}</Button>
              </form>
              {prefs.runShellCustom.length > 0 ? (
                <ul data-run-custom className="flex flex-wrap gap-1.5">
                  {prefs.runShellCustom.map((w) => (
                    <li key={w} className="flex items-center gap-0.5 rounded-md border border-border bg-hover pl-2 font-mono text-xs">
                      {w}
                      <IconButton label={S.custom.remove(w)} size="xs" variant="ghost-muted" onClick={() => prefs.update({ runShellCustom: prefs.runShellCustom.filter((x) => x !== w) })}><X /></IconButton>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </Row>
        </>
      ) : null}
      </div>
    </section>
  );
}
