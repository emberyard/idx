import { VOICE_NOTES, type VoiceEngine } from '@idx/protocol/config-voice';
import type { VoiceConfig } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { useClient } from '../store/context';
import { useLab } from '../store/labs';
import { Button, Input, Segmented } from '../ui';
import { Section, SettingRow } from './row';

const S = VOICE_NOTES.copy.settings;

/**
 * ticket 1247: Settings ▸ Phone ▸ Voice notes. Which engine turns a phone's voice note into text, the AssemblyAI key (sealed in the
 * host's secret store; only a masked hint ever comes back) and the whisper.cpp model. Words: `VOICE_NOTES.copy.settings`.
 * ticket 1268: the same card sits on Settings ▸ General as "Dictation" (desktop dictation uses the same engine).
 */
export function VoiceNotesCard({ name = 'Voice notes', title = S.title, intro = S.intro }: { name?: string; title?: string; intro?: string } = {}) {
  const client = useClient();
  const lab = useLab(VOICE_NOTES.labId);
  const [cfg, setCfg] = useState<VoiceConfig | null>(null);
  const [key, setKey] = useState('');
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    // A host without voice notes (an older build or a test host) answers nothing usable: the card stays hidden.
    client.call('voice.config', {}).then((r) => { if (alive && r && typeof r === 'object' && 'engine' in r) { setCfg(r); setModel(r.modelPath ?? ''); } }, () => undefined);
    return () => { alive = false; };
  }, [client, lab.state]);

  const run = async (f: () => Promise<VoiceConfig>, after?: () => void): Promise<void> => {
    setBusy(true);
    setError(null);
    try { const r = await f(); setCfg(r); after?.(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  if (!cfg) return null;
  const status = lab.state === 'off' ? S.labOff : cfg.status.ready && cfg.status.engine ? S.ready(S.engines[cfg.status.engine]) : S.notReady;
  const localLine = cfg.local.model ? S.modelUsing(cfg.local.model.split('/').pop() ?? cfg.local.model) : S.modelHint;
  return (
    <Section name={name} title={title} more={intro}>
      <SettingRow label={status} />
      <SettingRow label={S.engine} help={S.engineHint}>
        <Segmented<VoiceEngine> label={S.engine} value={cfg.engine} onValueChange={(v) => { void run(() => client.call('voice.save', { engine: v })); }}
          options={VOICE_NOTES.engines.map((e) => ({ value: e, label: S.engines[e] }))} />
      </SettingRow>
      <SettingRow label={S.key} help={cfg.keyHint ? `${S.keySaved(cfg.keyHint)}. ${S.keyHint}` : S.keyHint} {...(error ? { error } : {})}>
        <span className="flex items-center gap-2">
          <Input aria-label={S.key} type="password" placeholder={cfg.keyHint ?? S.keyPlaceholder} value={key} autoComplete="off" spellCheck={false}
            onChange={(e) => setKey(e.target.value)} className="w-56 max-w-full" />
          <Button size="sm" variant="primary" disabled={busy || key.trim() === ''} onClick={() => { void run(() => client.call('voice.save', { key }), () => setKey('')); }}>{S.save}</Button>
          {cfg.keyHint ? <Button size="sm" variant="secondary" disabled={busy} onClick={() => { void run(() => client.call('voice.clearKey', {})); }}>{S.remove}</Button> : null}
        </span>
      </SettingRow>
      <SettingRow label={S.model} help={localLine}>
        <span className="flex items-center gap-2">
          <Input aria-label={S.model} placeholder="ggml-small.bin" value={model} autoComplete="off" spellCheck={false} onChange={(e) => setModel(e.target.value)} className="w-56 max-w-full" />
          <Button size="sm" variant="secondary" disabled={busy || model === (cfg.modelPath ?? '')} onClick={() => { void run(() => client.call('voice.save', { modelPath: model.trim() === '' ? null : model.trim() })); }}>{S.save}</Button>
        </span>
      </SettingRow>
    </Section>
  );
}
