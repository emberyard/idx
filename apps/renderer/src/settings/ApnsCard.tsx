import { PHONE_APNS } from '@idx/protocol/config-phone-alerts';
import type { PhoneApnsConfig } from '@idx/protocol/schemas';
import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../lib/useAsync';
import { useClient } from '../store/context';
import { useResync } from '../store/resync';
import { Button, Dialog, DialogFooter, Input } from '../ui';
import { Section, SettingRow } from './row';

const S = PHONE_APNS.copy;

/** One plain line: can this Mac send iPhone alerts, and if not, what is missing. */
export function apnsStatusLine(c: PhoneApnsConfig): string {
  if (c.ready) return S.ready;
  const missing = [...(c.keyHint ? [] : [S.parts.key]), ...(c.keyId ? [] : [S.parts.keyId]), ...(c.teamId ? [] : [S.parts.teamId])];
  if (missing.length === 0) return S.locked;
  return missing.length === 3 ? S.none : S.missing(missing);
}

/**
 * Settings, Phone, iPhone alerts (ticket 1899): the person's own Apple push key, sealed in the host's secret store. The file is read here
 * once and handed to the host; only its name, the Key ID and the Team ID come back.
 */
export function ApnsCard() {
  const client = useClient();
  const [cfg, setCfg] = useState<PhoneApnsConfig | null>(null);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [keyId, setKeyId] = useState('');
  const [teamId, setTeamId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const show = (c: PhoneApnsConfig): void => { setCfg(c); setFile(null); setKeyId(c.keyId ?? ''); setTeamId(c.teamId ?? ''); };
  const sync = useResync('phone-apns');
  useEffect(() => {
    let alive = true;
    // A host without iPhone alerts (an older build or a test host) answers nothing usable: the card stays hidden.
    client.call('phone.apns.config', {}).then((c) => { if (alive && c && typeof c === 'object' && 'keyHint' in c) show(c); }, () => undefined);
    return () => { alive = false; };
  }, [client, sync]);

  const run = async (f: () => Promise<PhoneApnsConfig>): Promise<void> => {
    setBusy(true);
    setError(null);
    try { show(await f()); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  const choose = async (f: File | undefined): Promise<void> => {
    if (!f) return;
    setError(null);
    if (f.size > PHONE_APNS.maxKeyChars) { setError(S.badKey); return; }
    const text = await f.text().catch(() => null);
    if (text === null) { setError(S.badKey); return; }
    setFile({ name: f.name, text });
    const id = PHONE_APNS.keyFile.exec(f.name)?.[1];
    if (id) setKeyId(id);
  };
  if (!cfg) return null;
  const changed = file !== null || keyId.trim() !== (cfg.keyId ?? '') || teamId.trim() !== (cfg.teamId ?? '');
  const complete = (file !== null || cfg.keyHint !== null) && keyId.trim() !== '' && teamId.trim() !== '';
  return (
    <Section name="iPhone alerts" title={S.title} more={S.intro}>
      <SettingRow label={apnsStatusLine(cfg)} attrs={{ 'data-testid': 'apns-status' }} />
      <SettingRow label={S.key} help={file ? S.chosen(file.name) : cfg.keyHint ? S.keySaved(cfg.keyHint) : S.keyHelp}>
        <span className="flex items-center gap-2">
          <input ref={picker} type="file" accept=".p8" hidden data-testid="apns-file" onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ''; }} />
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => picker.current?.click()}>{file || cfg.keyHint ? S.chooseOther : S.choose}</Button>
          {cfg.keyHint ? <Button size="sm" variant="secondary" disabled={busy} data-testid="apns-remove" onClick={() => setRemoving(true)}>{S.remove}</Button> : null}
        </span>
      </SettingRow>
      <SettingRow label={S.keyId} help={S.keyIdHelp}>
        <Input aria-label={S.keyId} value={keyId} autoComplete="off" spellCheck={false} maxLength={PHONE_APNS.idChars} onChange={(e) => setKeyId(e.target.value)} className="w-56 max-w-full" />
      </SettingRow>
      <SettingRow label={S.teamId} help={S.teamIdHelp} {...(error ? { error } : {})}>
        <span className="flex items-center gap-2">
          <Input aria-label={S.teamId} value={teamId} autoComplete="off" spellCheck={false} maxLength={PHONE_APNS.idChars} onChange={(e) => setTeamId(e.target.value)} className="w-56 max-w-full" />
          <Button size="sm" variant="primary" disabled={busy || !changed || !complete} data-testid="apns-save"
            onClick={() => void run(() => client.call('phone.apns.save', { ...(file ? { key: file.text } : {}), keyId: keyId.trim(), teamId: teamId.trim() }))}>{S.save}</Button>
        </span>
      </SettingRow>
      <Dialog open={removing} onOpenChange={setRemoving} title={S.removeTitle} description={S.removeBody} severity="danger">
        <DialogFooter>
          <Button variant="primary" data-dialog-cancel onClick={() => setRemoving(false)}>{S.keep}</Button>
          <Button variant="secondary" data-testid="apns-remove-confirm" onClick={() => { setRemoving(false); void run(() => client.call('phone.apns.clear', {})); }}>{S.remove}</Button>
        </DialogFooter>
      </Dialog>
    </Section>
  );
}
