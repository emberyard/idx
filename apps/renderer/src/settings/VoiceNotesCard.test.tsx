import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { VOICE_NOTES } from '@idx/protocol/config-voice';
import type { LabRow, VoiceConfig } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { VoiceNotesCard } from './VoiceNotesCard';

const S = VOICE_NOTES.copy.settings;
const labRow = (state: LabRow['state']): LabRow => ({ id: VOICE_NOTES.labId, name: 'Voice notes from the phone', what: 'w', writes: 'w', since: '0.1.89', ships: 'off', limited: { kind: 'projects' }, state, projects: [], cap: null });
const status = (ready: boolean, engine: 'assemblyai' | 'local' | null = null) => ({ ready, engine, reason: ready ? null : ('noEngine' as const), maxSeconds: 300, maxBytes: VOICE_NOTES.maxBytes, chunkBytes: VOICE_NOTES.chunkBytes });
const cfg = (over: Partial<VoiceConfig> = {}): VoiceConfig => ({ enabled: true, engine: 'auto', keyHint: null, modelPath: null, status: status(false), local: { binary: null, model: null }, ...over });
afterEach(() => useLabsStore.setState({ snapshot: null, load: 'loading' }));

describe('Settings ▸ Phone ▸ Voice notes (ticket 1247)', () => {
  it('saves the AssemblyAI key through the host, clears the box and never shows the key back', async () => {
    useLabsStore.setState({ snapshot: { features: [labRow('on')] }, load: 'ready' });
    const saved = cfg({ keyHint: '••••cdef', status: status(true, 'assemblyai') });
    const client = createFakeHost({ 'voice.config': () => cfg(), 'voice.save': () => saved });
    const { user } = renderWithIdx(<VoiceNotesCard />, { client });
    expect(await screen.findByText(S.notReady)).toBeInTheDocument();
    const box = screen.getByLabelText(S.key);
    expect(box).toHaveAttribute('type', 'password');
    await user.type(box, 'aai_secret_0123456789');
    await user.click(screen.getAllByRole('button', { name: S.save })[0]!);
    expect(client.calls.find((c) => c.method === 'voice.save')?.params).toEqual({ key: 'aai_secret_0123456789' });
    expect(await screen.findByText(S.ready('AssemblyAI'))).toBeInTheDocument();
    expect(screen.getByLabelText(S.key)).toHaveValue('');
    expect(document.body.textContent).not.toContain('aai_secret_0123456789');
    expect(screen.getByRole('button', { name: S.remove })).toBeInTheDocument();
  });

  it('says the Labs switch is off, and the engine choice goes to the host', async () => {
    useLabsStore.setState({ snapshot: { features: [labRow('off')] }, load: 'ready' });
    const client = createFakeHost({ 'voice.config': () => cfg({ enabled: false }), 'voice.save': () => cfg({ engine: 'local' }) });
    const { user } = renderWithIdx(<VoiceNotesCard />, { client });
    expect(await screen.findByText(S.labOff)).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: S.engines.local }));
    expect(client.calls.find((c) => c.method === 'voice.save')?.params).toEqual({ engine: 'local' });
  });
});
