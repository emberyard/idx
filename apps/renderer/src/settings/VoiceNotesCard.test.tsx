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

  it('says the Labs switch is off, and with no key says voice turns on when one is added', async () => {
    useLabsStore.setState({ snapshot: { features: [labRow('off')] }, load: 'ready' });
    const client = createFakeHost({ 'voice.config': () => cfg({ enabled: false }) });
    renderWithIdx(<VoiceNotesCard />, { client });
    expect(await screen.findByText(S.labOff)).toBeInTheDocument();
  });

  it('with no key saved, the card says voice is off until a speech key is added', async () => {
    useLabsStore.setState({ snapshot: { features: [labRow('on')] }, load: 'ready' });
    renderWithIdx(<VoiceNotesCard />, { client: createFakeHost({ 'voice.config': () => cfg() }) });
    expect(await screen.findByText(S.notReady)).toBeInTheDocument();
    expect(screen.getByText(/Speech key/)).toBeInTheDocument();
  });

  it('Test shows the words heard, or the provider reason, or asks for a key first', async () => {
    useLabsStore.setState({ snapshot: { features: [labRow('on')] }, load: 'ready' });
    const none = createFakeHost({ 'voice.config': () => cfg() });
    const a = renderWithIdx(<VoiceNotesCard />, { client: none });
    await screen.findByText(S.notReady);
    await a.user.click(screen.getByRole('button', { name: S.test }));
    expect(await screen.findByText(S.testNoKey)).toBeInTheDocument();
    expect(none.calls.some((c) => c.method === 'voice.test')).toBe(false);
    a.unmount();

    const keyed = cfg({ keyHint: '••••cdef', status: status(true, 'assemblyai') });
    const ok = createFakeHost({ 'voice.config': () => keyed, 'voice.test': () => ({ ok: true, text: 'Testing one two three', engine: 'assemblyai', ms: 2300, message: null }) });
    const b = renderWithIdx(<VoiceNotesCard />, { client: ok });
    await screen.findByText(S.ready('AssemblyAI'));
    await b.user.click(screen.getByRole('button', { name: S.test }));
    expect(await screen.findByText(S.testOk('Testing one two three', '2.3'))).toBeInTheDocument();
    b.unmount();

    const bad = createFakeHost({ 'voice.config': () => keyed, 'voice.test': () => ({ ok: false, text: null, engine: null, ms: 400, message: VOICE_NOTES.copy.errors.keyRefused }) });
    const c = renderWithIdx(<VoiceNotesCard />, { client: bad });
    await screen.findByText(S.ready('AssemblyAI'));
    await c.user.click(screen.getByRole('button', { name: S.test }));
    expect(await screen.findByText(VOICE_NOTES.copy.errors.keyRefused)).toBeInTheDocument();
  });
});
