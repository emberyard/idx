import { act, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { useSafetyState } from '../store/safetyPrefs';
import { usePrefs } from '../theme/prefs';
import { ToastViewport } from '../ui';
import { AutonomousOffer } from './AutonomousOffer';

const Offer = () => <><AutonomousOffer /><ToastViewport /></>;
import { TrustLevelRow } from './TrustSettings';

beforeEach(() => { useSafetyState.setState({ state: 'ready' }); usePrefs.getState().update({ alwaysBypass: false, defaultMode: 'accept-edits' }); });

describe('Start new chats in Autonomous? (ticket 742)', () => {
  it('shows once for an existing install and changes nothing until Yes', async () => {
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 14 }), 'settings.set': () => ({ sandboxCleanupDays: 14 }), 'labs.set': () => ({ features: [] }), 'labs.get': () => ({ features: [] }) });
    const { user } = renderWithIdx(<Offer />, { client });
    expect(await screen.findByText('Start new chats in Autonomous?')).toBeInTheDocument();
    expect(usePrefs.getState().alwaysBypass).toBe(false);
    expect(client.calls.some((c) => c.method === 'settings.set')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Yes' }));
    await waitFor(() => expect(usePrefs.getState().alwaysBypass).toBe(true));
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ autonomousStart: true, autonomousOffer: 'yes' });
  });
  it('Not now leaves every setting alone and the card goes', async () => {
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 14 }), 'settings.set': () => ({ sandboxCleanupDays: 14 }) });
    const { user } = renderWithIdx(<Offer />, { client });
    await user.click(await screen.findByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.queryByText('Start new chats in Autonomous?')).toBeNull());
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ autonomousOffer: 'later' });
    expect(usePrefs.getState().alwaysBypass).toBe(false);
    expect(client.calls.some((c) => c.method === 'labs.set')).toBe(false);
  });
  it('is not shown once answered, or when Bypass is already on', async () => {
    const answered = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 14, autonomousOffer: 'later' as const }) });
    const a = renderWithIdx(<Offer />, { client: answered });
    await waitFor(() => expect(answered.calls.some((c) => c.method === 'settings.get')).toBe(true));
    expect(screen.queryByText('Start new chats in Autonomous?')).toBeNull();
    a.unmount();
    usePrefs.getState().update({ alwaysBypass: true });
    const on = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 14 }) });
    const b = renderWithIdx(<Offer />, { client: on });
    await act(async () => {});
    expect(on.calls.some((c) => c.method === 'settings.get')).toBe(false);
    expect(screen.queryByText('Start new chats in Autonomous?')).toBeNull();
  });
  it('the New chats start in row has an Autonomous tab that sets Bypass and the Autonomous mark', async () => {
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 14 }), 'settings.set': () => ({ sandboxCleanupDays: 14 }) });
    const { user } = renderWithIdx(<TrustLevelRow />, { client });
    await user.click(await screen.findByRole('tab', { name: 'Autonomous' }));
    expect(usePrefs.getState().alwaysBypass).toBe(true);
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ autonomousStart: true });
  });
});
