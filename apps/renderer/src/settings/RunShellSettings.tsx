import { RUN_SHELL } from '#config';
import { X } from 'lucide-react';
import { useState } from 'react';
import { usePrefs } from '../theme/prefs';
import { Button, Check, IconButton, Input, Tabs, toast } from '../ui';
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
export function RunShellSettings() {
  const prefs = usePrefs();
  const [word, setWord] = useState('');
  const add = (): void => {
    const w = word.trim();
    if (w === '' || prefs.runShellCustom.some((x) => x.toLowerCase() === w.toLowerCase())) { setWord(''); return; }
    prefs.update({ runShellCustom: [...prefs.runShellCustom, w] });
    setWord('');
  };
  return (
    <>
      <Row label={S.section} description={S.sectionHint} compact>
        <Button variant="outline" size="sm" data-run-reset disabled={runShellIsDefault(prefs)}
          onClick={() => { prefs.update({ runShellEnabled: true, runShellConfirmAll: false, runShellOff: [], runShellCustom: [] }); toast({ title: S.resetDone, tone: 'success' }); }}>{S.reset}</Button>
      </Row>
      <Row label={S.enabled.label} description={S.enabled.description}>
        <Tabs label={S.enabled.label} value={prefs.runShellEnabled ? 'on' : 'off'} onValueChange={(v) => prefs.update({ runShellEnabled: v === 'on' })}
          items={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} />
      </Row>
      {prefs.runShellEnabled ? (
        <>
          <Row label={S.confirmAll.label} description={S.confirmAll.description}>
            <Tabs label={S.confirmAll.label} value={prefs.runShellConfirmAll ? 'on' : 'off'} onValueChange={(v) => prefs.update({ runShellConfirmAll: v === 'on' })}
              items={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} />
          </Row>
          <Row label={S.risky.label} description={S.risky.description}>
            <ul data-run-risky className="flex min-w-60 flex-col gap-0.5">
              {RUN_SHELL.risky.map((k) => {
                const on = !prefs.runShellOff.includes(k.id);
                return (
                  <li key={k.id} className="flex items-center gap-2 text-sm">
                    <Check checked={on} aria-label={k.label} data-risky-id={k.id}
                      onChange={() => prefs.update({ runShellOff: on ? [...prefs.runShellOff, k.id] : prefs.runShellOff.filter((x) => x !== k.id) })} />
                    <span>{k.label}</span>
                    <code className="font-mono text-xs text-muted-foreground">{k.example}</code>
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
    </>
  );
}
