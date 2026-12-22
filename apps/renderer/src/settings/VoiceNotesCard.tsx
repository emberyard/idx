import { VOICE_NOTES } from '@idx/protocol/config-voice';
import type { VoiceConfig } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { useClient } from '../store/context';
import { useLab } from '../store/labs';
import { Button, Input } from '../ui';
import { Section, SettingRow } from './row';
import { useResync } from '../store/resync';

const S = VOICE_NOTES.copy.settings;

/**
 * Settings ▸ Phone ▸ Voice notes (also on Settings ▸ General as Dictation): the speech key, sealed in the host's secret store
 * (only a masked hint comes back), and a Test. Voice is available only while a key is saved. Words: `VOICE_NOTES.copy.settings`.
 */
export function VoiceNotesCard({ name = 'Voice notes', title = S.title, intro = S.intro }: { name?: string; title?: string; intro?: string } = {}) {
  const client = useClient();
  const lab = useLab(VOICE_NOTES.labId);
  const [cfg, setCfg] = useState<VoiceConfig | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [test, setTest] = useState<{ ok: boolean; line: string } | null>(null);
  const [testing, setTesting] = useState(false);

  const sync = useResync('voice-config');
  useEffect(() => {
    let alive = true;
    // A host without voice notes (an older build or a test host) answers nothing usable: the card stays hidden.
    client.call('voice.config', {}).then((r) => { if (alive && r && typeof r === 'object' && 'engine' in r) { setCfg(r); } }, () => undefined);
    return () => { alive = false; };
  }, [client, lab.state, sync]);

  const run = async (f: () => Promise<VoiceConfig>, after?: () => void): Promise<void> => {
    setBusy(true);
    setError(null);
    try { const r = await f(); setCfg(r); after?.(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const runTest = async (): Promise<void> => {
    if (!cfg) return;
    setTest(null);
    if (!cfg.status.ready && !cfg.keyHint) { setTest({ ok: false, line: S.testNoKey }); return; }
    setTesting(true);
    try {
      const r = await client.call('voice.test', {});
      setTest(r.ok && r.text ? { ok: true, line: S.testOk(r.text, (r.ms / 1000).toFixed(1)) } : { ok: false, line: r.message ?? VOICE_NOTES.copy.errors.failed });
    } catch (e) { setTest({ ok: false, line: e instanceof Error ? e.message : String(e) }); } finally { setTesting(false); }
  };
  if (!cfg) return null;
  const status = lab.state === 'off' ? S.labOff : cfg.status.ready && cfg.status.engine ? S.ready(S.engines[cfg.status.engine]) : S.notReady;
  return (
    <Section name={name} title={title} more={intro}>
      <SettingRow label={status} />
      <SettingRow label={S.key} help={cfg.keyHint ? `${S.keySaved(cfg.keyHint)}. ${S.keyHint}` : S.keyHint} {...(error ? { error } : test && !test.ok ? { error: test.line } : {})}>
        <span className="flex items-center gap-2">
          <Input aria-label={S.key} type="password" placeholder={cfg.keyHint ?? S.keyPlaceholder} value={key} autoComplete="off" spellCheck={false}
            onChange={(e) => setKey(e.target.value)} className="w-56 max-w-full" />
          <Button size="sm" variant="primary" disabled={busy || key.trim() === ''} onClick={() => { void run(() => client.call('voice.save', { key }), () => setKey('')); }}>{S.save}</Button>
          {cfg.keyHint ? <Button size="sm" variant="secondary" disabled={busy} onClick={() => { void run(() => client.call('voice.clearKey', {})); }}>{S.remove}</Button> : null}
          <Button size="sm" variant="secondary" disabled={busy || testing} onClick={() => { void runTest(); }}>{testing ? S.testing : S.test}</Button>
        </span>
      </SettingRow>
      {test?.ok ? <SettingRow label={test.line} /> : null}
    </Section>
  );
}
