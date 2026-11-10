import { act, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { useSafetyState } from '../store/safetyPrefs';
import { usePrefs } from '../theme/prefs';
import { AutonomousOffer, resetAutonomousOffer, showAutonomousOffer } from './AutonomousOffer';

const Offer = AutonomousOffer;
import { TrustLevelRow } from './TrustSettings';

beforeEach(() => { resetAutonomousOffer(); useSafetyState.setState({ state: 'ready' }); usePrefs.getState().update({ alwaysBypass: false, defaultMode: 'accept-edits' }); });

describe('IDX-786 S3: the Bypass offer has one place', () => {
  it('is the home page only', () => {
    expect(showAutonomousOffer('home')).toBe(true);
    expect(showAutonomousOffer('empty-project')).toBe(false);
    expect(showAutonomousOffer('trust')).toBe(false);
  });
  it('is not on the Trust page', async () => {
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 14 }) });
    renderWithIdx(<><TrustLevelRow /></>, { client, state: { view: 'settings', settingsSection: 'permissions' } });
    await act(async () => {});
    expect(screen.queryByText('Start new chats in Bypass?')).toBeNull();
  });
});

describe('Start new chats in Bypass? (ticket 742, ticket 755)', () => {
  it('shows once for an existing install and changes nothing until Yes', async () => {
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 14 }), 'settings.set': () => ({ sandboxCleanupDays: 14 }), 'labs.set': () => ({ features: [] }), 'labs.get': () => ({ features: [] }) });
    const { user } = renderWithIdx(<Offer />, { client });
    expect(await screen.findByText('Start new chats in Bypass?')).toBeInTheDocument();
    expect(screen.queryByText(/Autonomous/)).toBeNull();
    expect(usePrefs.getState().alwaysBypass).toBe(false);
    // IDX-1162: showing the card records "Not now" once (never Bypass); nothing else is written.
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'settings.set').map((c) => c.params)).toEqual([{ autonomousOffer: 'later' }]));
    await user.click(screen.getByRole('button', { name: 'Yes' }));
    await waitFor(() => expect(usePrefs.getState().alwaysBypass).toBe(true));
    expect(client.calls.filter((c) => c.method === 'settings.set').at(-1)?.params).toEqual({ autonomousStart: true, autonomousOffer: 'yes', approvalAwayMinutes: 3 });
  });
  it('Not now leaves every setting alone and the card goes', async () => {
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 14 }), 'settings.set': () => ({ sandboxCleanupDays: 14 }) });
    const { user } = renderWithIdx(<Offer />, { client });
    await user.click(await screen.findByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.queryByText('Start new chats in Bypass?')).toBeNull());
    expect(client.calls.filter((c) => c.method === 'settings.set').at(-1)?.params).toEqual({ autonomousOffer: 'later' });
    expect(usePrefs.getState().alwaysBypass).toBe(false);
    expect(client.calls.some((c) => c.method === 'labs.set')).toBe(false);
  });
  it('IDX-1162: asks once. The card shown on one new chat is not shown on the next, even if it was never answered', async () => {
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 14 }), 'settings.set': () => ({ sandboxCleanupDays: 14 }) });
    const first = renderWithIdx(<Offer />, { client });
    expect(await screen.findByText('Start new chats in Bypass?')).toBeInTheDocument();
    await waitFor(() => expect(client.calls.some((c) => c.method === 'settings.set')).toBe(true));
    first.unmount();
    renderWithIdx(<Offer />, { client });
    await act(async () => {});
    expect(screen.queryByText('Start new chats in Bypass?')).toBeNull();
    expect(usePrefs.getState().alwaysBypass).toBe(false);
  });
  it('is not shown once answered, or when Bypass is already on', async () => {
    const answered = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 14, autonomousOffer: 'later' as const }) });
    const a = renderWithIdx(<Offer />, { client: answered });
    await waitFor(() => expect(answered.calls.some((c) => c.method === 'settings.get')).toBe(true));
    expect(screen.queryByText('Start new chats in Bypass?')).toBeNull();
    a.unmount();
    resetAutonomousOffer();
    usePrefs.getState().update({ alwaysBypass: true });
    const on = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 14 }) });
    const b = renderWithIdx(<Offer />, { client: on });
    await act(async () => {});
    expect(screen.queryByText('Start new chats in Bypass?')).toBeNull();
  });
  it('the New chats start in row uses Bypass once (ticket 755: no second Autonomous tab)', async () => {
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 14 }), 'settings.set': () => ({ sandboxCleanupDays: 14 }) });
    renderWithIdx(<TrustLevelRow />, { client });
    expect(screen.queryByRole('tab', { name: 'Autonomous' })).toBeNull();
    expect(await screen.findByRole('tab', { name: 'Ask first' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Accept edits' })).toBeInTheDocument();
    expect(screen.getAllByRole('tab', { name: 'Bypass' })).toHaveLength(1);
    expect(screen.getByRole('tab', { name: 'Last used' })).toHaveAttribute('aria-selected', 'true');
  });
});
